import "server-only";
import type { ConfiguracaoFiscal, Prisma } from "@prisma/client";
import { listarContratosParaRecebimento } from "../consultas/contratos-para-recebimento";
import { filtroGovernanca } from "../governanca/filtros";
import { ErroFiscal, validarEmitente } from "./dominio";
import { infraestruturaFiscal } from "./focus";
import { validarPerfil } from "./prestacao-aluguel";
import type { RegraContrato, SelecaoFiscal, TributacaoLocacao } from "./eventos-aluguel";

export async function opcoesAluguel(tx: Prisma.TransactionClient) {
  const [contratos, proprietarios] = await Promise.all([
    listarContratosParaRecebimento(tx),
    tx.pessoa.findMany({
      where: { ativo: true, papeis: { some: { papel: "PROPRIETARIO" } }, ...await filtroGovernanca(tx, "PESSOA") },
      select: { id: true, nome: true }, orderBy: { nome: "asc" },
    }),
  ]);
  return { contratos: contratos.map(c => ({
    chave: c.valor.startsWith("WIDESYS:") ? c.valor : "BRISA:" + c.valor,
    rotulo: c.rotulo, detalhe: c.valor.startsWith("WIDESYS:") ? "Contrato Widesys" : "Contrato Brisa",
  })), proprietarios };
}

export function validarContratos(opcoes: Awaited<ReturnType<typeof opcoesAluguel>>, json: string) {
  const entradas = JSON.parse(json);
  if (!entradas || Array.isArray(entradas) || typeof entradas !== "object") throw new ErroFiscal("Revise a seleção de contratos.");
  const permitidos = new Set(opcoes.contratos.map(c => c.chave));
  const proprietarios = new Set(opcoes.proprietarios.map(p => p.id));
  const regras: SelecaoFiscal = {};
  for (const [chave, r] of Object.entries(entradas as SelecaoFiscal)) {
    const nativo = chave.startsWith("BRISA:");
    if (!permitidos.has(chave) || !r || !["ADMINISTRACAO", "RESIDENCIAL", "COMERCIAL"].includes(r.tipo)
      || !["0", "1"].includes(r.consumidorFinal) || typeof r.ibge !== "string" || !/^(?:[1-9]\d{6})?$/.test(r.ibge)
      || (nativo ? r.tipo !== "ADMINISTRACAO" || !proprietarios.has(r.proprietarioId) : r.proprietarioId !== "")) {
      throw new ErroFiscal("Confira o contrato, o tomador, o município e a opção de consumidor final.");
    }
    regras[chave] = { tipo: r.tipo, consumidorFinal: r.consumidorFinal, ibge: r.ibge, proprietarioId: r.proprietarioId };
  }
  return regras;
}

export async function validarTransmissao(tx: Prisma.TransactionClient, config: ConfiguracaoFiscal, regra: RegraContrato, locacao: TributacaoLocacao) {
  validarEmitente(config);
  const perfil = validarPerfil(config, regra, locacao);
  const propria = regra.tipo !== "ADMINISTRACAO";
  const infra = infraestruturaFiscal(config.ambiente, propria);
  if (!config.habilitada || !infra.token || process.env.FISCAL_FILA_ATIVA !== "1")
    throw new ErroFiscal("Confira a transmissão, o token deste tipo de nota e o processamento no servidor.");
  if (config.ambiente === "PRODUCAO") {
    if (!config.homologacaoValidada || !infra.producaoLiberada)
      throw new ErroFiscal("Valide a homologação e a liberação em produção para a operação selecionada.");
    const ensaios = await tx.emissaoAluguel.findMany({ where: { ambiente: "HOMOLOGACAO", perfilTeste: perfil, estado: "TESTADA" }, select: { notaId: true } });
    const prova = await tx.notaFiscalServico.findFirst({
      where: { AND: [await filtroGovernanca(tx, "NFSE")], id: { in: ensaios.flatMap(e => e.notaId ? [e.notaId] : []) },
        status: "AUTORIZADA", ambiente: "HOMOLOGACAO", emitenteCnpj: config.emitenteCnpj },
      select: { id: true },
    });
    if (!prova) throw new ErroFiscal("Falta uma nota automática autorizada em homologação para esta operação e opção de consumidor final.");
  }
  return perfil;
}
