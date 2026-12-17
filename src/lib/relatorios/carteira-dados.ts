import "server-only";
import { prisma } from "../db";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { normalizar } from "../dominio/normalizacao";
import { dataValida } from "../dominio/periodo";
import { filtrarFontesGovernadas } from "../governanca/filtros";
import { planejarConfiancaWidesys } from "../unificacao/confianca-widesys";
import { chaveFonte, derivarFontesUnificacao } from "../unificacao/fontes";
import { projetarUnificados } from "../unificacao/reconciliacao";
import type { LinhaUnificada } from "../unificacao/tipos";

const dadosPessoais = {
  id: true, nome: true, cpfCnpj: true, endereco: true, numeroEndereco: true,
  bairro: true, cidade: true, uf: true, cep: true,
} as const;

function texto(l: LinhaUnificada, campo: string) {
  const valor = l.campos[campo]?.valor;
  return typeof valor === "string" && valor.trim() && !contemComissaoRestrita(valor) ? valor.trim() : null;
}

function origem(l: LinhaUnificada) {
  return l.origens.length > 1 ? "Brisa + Widesys" : l.origem === "WIDESYS" ? "Widesys" : "Brisa";
}

function porFonte<T extends { fontes: string[] }>(itens: T[]) {
  const mapa = new Map<string, T>();
  for (const item of itens) for (const chave of item.fontes) mapa.set(chave, item);
  return mapa;
}

/** Mesmos campos usados nos hashes da unificação. Uma leitura consistente sem
 * carregar títulos, movimentos, anexos ou planilhas para consultar cadastros. */
export async function lerCarteira(hoje: string) {
  const [governados, decisoes, locatarios, pessoas, unidades, imoveis, contratos, contratosLegados] =
    await prisma.$transaction([
      prisma.recursoGovernado.findMany({
        where: { status: { not: "ATIVO" } }, select: { tipo: true, origemId: true, status: true },
      }),
      prisma.unificacaoRegistro.findMany({ where: { dominio: { in: ["PESSOA", "IMOVEL", "CONTRATO"] } } }),
      prisma.locatario.findMany({ select: {
        ...dadosPessoais, pessoaId: true, email: true, telefone: true, contato: true,
      } }),
      prisma.pessoa.findMany({ where: { origem: { in: ["BRISA", "WIDESYS"] } }, select: {
        ...dadosPessoais, origem: true, legadoId: true, ativo: true,
        papeis: { select: { papel: true } },
        emails: { orderBy: { principal: "desc" }, select: { email: true } },
        telefones: { orderBy: { principal: "desc" }, select: { telefone: true } },
      } }),
      prisma.unidade.findMany({ select: {
        id: true, identificacao: true, tipo: true, ativo: true,
        empreendimento: { select: { id: true, nome: true, ativo: true } },
      } }),
      prisma.imovelLegado.findMany({ where: { origem: "WIDESYS" }, select: {
        id: true, legadoId: true, nome: true, referencia: true, empreendimentoNome: true,
        empreendimentoLegadoId: true, endereco: true, numeroEndereco: true, tipo: true,
        cidade: true, uf: true, valorLocacao: true, valorIptu: true, valorCondominio: true,
        proprietarios: { where: { origem: "WIDESYS" }, select: {
          pessoaId: true, proprietarioLegadoId: true, principal: true,
        } },
      } }),
      prisma.contrato.findMany({ select: {
        id: true, locatarioId: true, unidadeId: true, valorBase: true, inicio: true,
        fim: true, iptu: true, condominio: true, status: true, observacao: true, mesReajuste: true,
        locatario: { select: { nome: true } },
        unidade: { select: { identificacao: true, empreendimento: { select: { nome: true } } } },
      } }),
      prisma.contratoLegado.findMany({ where: { origem: "WIDESYS" }, select: {
        id: true, legadoId: true, imovelLegadoId: true, numeroContrato: true,
        statusImportacao: true, quarentenaMotivo: true, valorLocacao: true,
        valorAdministracao: true, inicio: true, fim: true, situacaoOrigem: true, proximoReajuste: true,
        partes: { orderBy: { ordem: "asc" }, select: { papel: true, pessoaLegadoId: true, statusImportacao: true } },
      } }),
    ]);
  const inativos = new Set(governados.map(g => g.tipo + ":" + g.origemId));
  const pessoasAtivas = pessoas.filter(p => p.ativo && !inativos.has("PESSOA:" + p.id));
  const widesys = pessoasAtivas.filter(p => p.origem === "WIDESYS");
  const pessoaPorLegado = new Map(widesys.map(p => [p.legadoId, p.id]));
  const fontes = filtrarFontesGovernadas(await derivarFontesUnificacao({
    locatarios, pessoas: widesys, imoveis, contratos, contratosLegados,
    unidades: unidades.filter(u => u.ativo && u.empreendimento.ativo && !inativos.has("EMPREENDIMENTO:" + u.empreendimento.id)),
    recebimentos: [], titulos: [], pagamentos: [], baixas: [], caixa: [], movimentos: [],
    parametros: [], despesas: [], caixasDespesasGovernados: [], caixasDespesasDecisoes: [],
    recebimentosWidesysLocais: [], contasContratosLegados: [],
  }, false), governados);

  const linhas = projetarUnificados(fontes, decisoes);
  const analisados = new Set(decisoes.map(d => d.chave));
  // Só uma captura ainda sem decisão pode usar a regra de confiança da
  // origem. Uma decisão pendente, vencida ou vinculada nunca volta aos totais.
  const ativos = linhas.filter(l => !l.restrito && l.qualidade === "OK" && (
    l.contabiliza || (!analisados.has(l.chave) && planejarConfiancaWidesys(l, l.candidatos, undefined)?.status === "ATIVO")
  ));

  const cadastros = ativos.filter(l => l.dominio === "PESSOA").map(l => ({
    fontes: l.fontes, origem: origem(l), nome: texto(l, "nome") ?? "Sem nome",
    papeis: l.papeis ?? [], documento: !!texto(l, "documento"),
    email: !!texto(l, "email"), telefone: !!texto(l, "telefone"),
  }));
  const pessoaPorChave = porFonte(cadastros);
  // O fornecedor manual mora em Pessoa e o inquilino em Locatario. Somente
  // a FK explícita (ou o vínculo já validado acima) reúne os dois cadastros.
  const locPorPessoa = new Map(locatarios.filter(l => l.pessoaId).map(l => [l.pessoaId, l.id]));
  for (const p of pessoasAtivas) {
    const chave = chaveFonte(p.origem, "PESSOA", p.id);
    const idLoc = locPorPessoa.get(p.id);
    const vinculado = idLoc && pessoaPorChave.get(chaveFonte("BRISA", "PESSOA", idLoc));
    if (vinculado && !pessoaPorChave.has(chave) && !analisados.has(chave)) {
      vinculado.papeis = [...new Set([...vinculado.papeis, ...p.papeis.map(v => v.papel)])];
      vinculado.email ||= p.emails.some(v => !!v.email.trim());
      vinculado.telefone ||= p.telefones.some(v => !!v.telefone.trim());
      vinculado.documento ||= !!p.cpfCnpj?.trim();
      if (p.origem === "WIDESYS") vinculado.origem = "Brisa + Widesys";
      pessoaPorChave.set(chave, vinculado);
    } else if (p.origem === "BRISA" && !vinculado) {
      cadastros.push({
        fontes: [chave], nome: contemComissaoRestrita(p.nome) ? "Sem nome" : p.nome, origem: "Brisa",
        papeis: p.papeis.map(v => v.papel), documento: !!p.cpfCnpj?.trim(),
        email: p.emails.some(v => !!v.email.trim()), telefone: p.telefones.some(v => !!v.telefone.trim()),
      });
    }
  }

  const porUnidade = new Map(unidades.map(u => [u.id, u.empreendimento.id]));
  const porImovel = new Map(imoveis.map(i => [i.id, i.empreendimentoLegadoId]));
  const inventario = ativos.filter(l => l.dominio === "IMOVEL").map(l => {
    const empreendimento = texto(l, "empreendimento") ?? "Sem empreendimento";
    const grupo = l.origem + ":" + (l.origem === "BRISA" ? porUnidade.get(l.origemId) : porImovel.get(l.origemId) ?? empreendimento);
    return {
      grupo, empreendimento, fontes: l.fontes, origem: origem(l),
      nome: texto(l, "nome") ?? texto(l, "referencia") ?? "Sem identificação",
      tipo: texto(l, "tipo"), contratos: 0, pendente: false,
    };
  });
  const imovelPorChave = porFonte(inventario);
  const vinculos = new Map<string, {
    imovel: typeof inventario[number]; titular: typeof cadastros[number]; principal: boolean;
  }>();
  for (const i of imoveis) {
    const imovel = imovelPorChave.get(chaveFonte("WIDESYS", "IMOVEL", i.id));
    if (!imovel) continue;
    for (const v of i.proprietarios) {
      const id = pessoaPorLegado.get(v.proprietarioLegadoId);
      if (!id || (v.pessoaId && v.pessoaId !== id)) continue;
      const titular = pessoaPorChave.get(chaveFonte("WIDESYS", "PESSOA", id));
      if (!titular) continue;
      const par = JSON.stringify([imovel.fontes[0], titular.fontes[0]]);
      if (!vinculos.has(par) || v.principal) vinculos.set(par, { imovel, titular, principal: v.principal });
    }
  }

  const legado = new Map(contratosLegados.map(c => [c.id, c]));
  const reajuste = new Map(contratos.map(c => [c.id, c.mesReajuste]));
  const principais = new Set(ativos);
  const locacoes = linhas.flatMap(l => {
    if (l.dominio !== "CONTRATO" || l.estado === "AUSENTE" || l.estado === "VINCULADO") return [];
    const imovel = imovelPorChave.get(l.imovelChave ?? "");
    if (l.imovelChave && !imovel) return [];
    const c = l.origem === "WIDESYS" ? legado.get(l.origemId) : undefined;
    const situacao = normalizar(texto(l, "situacao")).replace(/^[^A-Z0-9]+/, "");
    const inicio = texto(l, "inicio"), fim = texto(l, "fim");
    if (c ? !["ATIVO", "VIGENTE", "EM VIGOR"].includes(situacao)
      : !["ATIVO", "ACORDO"].includes(situacao) || !l.pessoaChave) return [];
    if (!principais.has(l) || (inicio && !dataValida(inicio)) || (fim && !dataValida(fim))
      || (inicio && fim && inicio > fim)) {
      if (imovel) imovel.pendente = true;
      return [];
    }
    const vigente = (!inicio || inicio <= hoje) && (!fim || fim >= hoje);
    if (vigente && imovel) imovel.contratos++;
    const partes = c ? c.partes.flatMap(p => {
      if (p.papel !== "INQUILINO" || ["AUSENTE_NA_FONTE", "QUARENTENA"].includes(p.statusImportacao)) return [];
      const id = pessoaPorLegado.get(p.pessoaLegadoId ?? "");
      return id ? [chaveFonte("WIDESYS", "PESSOA", id)] : [];
    }) : [l.pessoaChave!];
    const inquilinos = [...new Set(partes.map(chave => pessoaPorChave.get(chave)).filter(p => !!p))];
    return [{
      codigo: c ? texto(l, "numero") ?? c.legadoId : "Brisa", origem: origem(l),
      empreendimento: imovel?.empreendimento ?? null, imovel: imovel?.nome ?? null,
      inquilino: inquilinos.map(p => p.nome).join(", ") || null, inicio, fim, vigente,
      aluguel: l.valor ?? null, reajuste: c?.proximoReajuste ?? null,
      mesReajuste: c ? null : reajuste.get(l.origemId) ?? null,
    }];
  });
  return { cadastros, inventario, proprietarios: [...vinculos.values()], locacoes };
}

export type Carteira = Awaited<ReturnType<typeof lerCarteira>>;
