import "server-only";
import { randomUUID } from "node:crypto";
import type { EmissaoAluguel, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { recursoEstaAtivo } from "../governanca/filtros";
import { prepararPrestacao } from "./prestacao-aluguel";
import { dadosAluguel, proprietarioManual } from "./dados-aluguel";
import { ErroFiscal, hashConfiguracaoFiscal, hashFiscal, chaveFiscal } from "./dominio";
import { chamarFocusFiscal, type RetornoFiscal } from "./focus";
import { registrarRetorno, reservarDps } from "./servico";
import { lerSelecao, versaoRegra, type TributacaoLocacao } from "./eventos-aluguel";
import { validarTransmissao } from "./politica-aluguel";
import { enviarEmailFiscal } from "./email-automatico";

type Banco = Prisma.TransactionClient;
const automaticos = ["AGUARDANDO", "CONSULTAR", "EMAIL", "ENVIANDO"];
const aguardar = (ms: number) => new Date(Date.now() + ms);
const atraso = (n: number) => aguardar(Math.min(30_000 * 2 ** Math.min(n, 5), 900_000));
const liberar = { reserva: null, reservadoEm: null };

async function parametros(tx: Banco, e: EmissaoAluguel) {
  const auto = await tx.automacaoFiscal.findUnique({ where: { id: "goiania" } });
  const config = await tx.configuracaoFiscal.findUnique({ where: { id: "goiania" } });
  if (!auto?.ativa || !config?.habilitada || config.ambiente !== e.ambiente || auto.ambiente !== e.ambiente
    || auto.configHash !== hashConfiguracaoFiscal(config)) throw new ErroFiscal("Automação pausada ou configuração alterada. Revalide as regras.");
  const usuario = await tx.usuario.findUnique({ where: { id: auto.autorizadoPor }, select: { ativo: true, perfil: true } });
  if (!usuario?.ativo || usuario.perfil !== "ADMINISTRADOR") throw new ErroFiscal("Uma nova autorização administrativa é necessária.");
  const regra = lerSelecao(auto.contratos)[e.contrato];
  if (!regra || e.regraHash !== versaoRegra(auto, regra)) throw new ErroFiscal("A regra deste contrato mudou. Confira antes de prosseguir.");
  const locacao: TributacaoLocacao = JSON.parse(auto.locacao);
  return { config, regra, locacao, usuarioId: auto.autorizadoPor };
}

async function preparar(tx: Banco, e: EmissaoAluguel) {
  const { config, regra, locacao, usuarioId } = await parametros(tx, e);
  const aluguel = await dadosAluguel(tx, e.origem, e.origemId);
  if (!aluguel.legado) aluguel.proprietario = await proprietarioManual(tx, regra.proprietarioId);
  const d = prepararPrestacao(config, e, regra, locacao, aluguel);
  if (e.chave !== chaveFiscal(config, d.origemChave)) throw new ErroFiscal("A identidade da prestação mudou.");
  return { ...d, config, regra, locacao, usuarioId };
}

async function proximo(tx: Banco, id: string, reserva: string) {
  const e = await tx.emissaoAluguel.findUniqueOrThrow({ where: { id } });
  if (e.reserva !== reserva) return;
  if (e.estado === "ENVIANDO") {
    // Queda depois de reservar um e-mail. Mesmo após 24h não disparar outra mensagem.
    await tx.emissaoAluguel.update({ where: { id }, data: { ...liberar, estado: "EMAIL_INCERTO", motivo: "Confira no Resend se o envio foi aceito." } });
    return;
  }
  if (!e.notaId) {
    const d = await preparar(tx, e);
    await validarTransmissao(tx, d.config, d.regra, d.locacao);
    if (await tx.notaFiscalServico.findUnique({ where: { chaveIdempotencia: e.chave } }))
      throw new ErroFiscal("A prestação já possui documento. Confira o histórico, sem emitir novamente.");
    await reservarDps(tx, d.config);
    const lockEm = new Date();
    const nota = await tx.notaFiscalServico.create({ data: {
      chaveIdempotencia: e.chave, referencia: "BRISA" + randomUUID().replaceAll("-", ""), origemChave: d.origemChave,
      ambiente: e.ambiente, emitenteCnpj: d.config.emitenteCnpj, status: "TRANSMITINDO", competencia: e.data,
      tomadorNome: String(d.payload.razao_social_tomador), tomadorDocumento: d.documento,
      valorServico: d.valor, descricao: d.descricao, payload: JSON.stringify(d.payload),
      payloadHash: hashFiscal(d.payload), configHash: hashConfiguracaoFiscal(d.config), lockEm, tentativas: 1,
      criadoPor: d.usuarioId, aprovadoPor: d.usuarioId, aprovadoEm: lockEm, transmitidoEm: lockEm,
      eventos: { create: { tipo: "AUTOMACAO_RESERVADA", mensagem: "Regra autorizada por contrato. " + e.evento + " · " + e.canal + ". DPS reservada.", usuarioId: d.usuarioId } },
    } });
    await tx.emissaoAluguel.update({ where: { id }, data: { notaId: nota.id, perfilTeste: d.perfilTeste,
      email: d.email, destinatarioHash: hashFiscal([d.documento, d.email]), estado: "CONSULTAR" } });
    return { tipo: "EMITIR" as const, nota, lockEm, propria: d.propria, usuarioId: d.usuarioId };
  }

  const nota = await tx.notaFiscalServico.findUniqueOrThrow({ where: { id: e.notaId } });
  if (!await recursoEstaAtivo(tx, "NFSE", nota.id) || nota.chaveIdempotencia !== e.chave || nota.ambiente !== e.ambiente
    || hashFiscal(JSON.parse(nota.payload)) !== nota.payloadHash) throw new ErroFiscal("Documento excluído ou divergente. Confira o histórico fiscal.");
  if (["CANCELADA", "REJEITADA"].includes(nota.status)) throw new ErroFiscal("Nota " + nota.status.toLowerCase() + ". Confira a referência com o provedor.");
  if (nota.status === "AUTORIZADA" && e.ambiente === "HOMOLOGACAO") {
    await tx.emissaoAluguel.update({ where: { id }, data: { ...liberar, estado: "TESTADA", motivo: "Autorizada em homologação. Nenhum e-mail enviado." } });
    return;
  }
  if (nota.status === "AUTORIZADA" && nota.urlDocumento) {
    const d = await preparar(tx, e);
    if (d.valor !== nota.valorServico || d.documento !== nota.tomadorDocumento || e.destinatarioHash !== hashFiscal([d.documento, d.email])
      || d.email !== e.email) throw new ErroFiscal("O valor ou o destinatário mudou. E-mail bloqueado para conferência.");
    if (nota.lockEm && nota.lockEm.getTime() > Date.now() - 120000) throw new ErroFiscal("Aguarde a consulta em andamento.");
    await tx.emissaoAluguel.update({ where: { id }, data: { estado: "ENVIANDO" } });
    return { tipo: "EMAIL" as const, nota, email: d.email, usuarioId: d.usuarioId };
  }
  if (!["PROCESSANDO", "INCERTA", "TRANSMITINDO", "AUTORIZADA"].includes(nota.status))
    throw new ErroFiscal("Verifique a situação da nota antes de prosseguir.");
  if ((nota.lockEm && nota.lockEm.getTime() > Date.now() - 120000)
      || (nota.consultadoEm && nota.consultadoEm.getTime() > Date.now() - 15000)) {
    await tx.emissaoAluguel.update({ where: { id }, data: { ...liberar, proximaEm: aguardar(30000) } });
    return;
  }
  const lockEm = new Date();
  await tx.notaFiscalServico.update({ where: { id: nota.id }, data: { lockEm } });
  return { tipo: "CONSULTAR" as const, nota, lockEm, propria: JSON.parse(nota.payload).codigo_tributacao_nacional_iss === "990301", usuarioId: nota.criadoPor };
}

async function executar(e: EmissaoAluguel, reserva: string) {
  const acao = await prisma.$transaction(tx => proximo(tx, e.id, reserva), { timeout: 15000 });
  if (!acao) return;
  const { nota, usuarioId } = acao;
  if (acao.tipo === "EMAIL") {
    const r = await enviarEmailFiscal({ ambiente: nota.ambiente, status: nota.status, referencia: nota.referencia,
      numero: nota.numero, urlDocumento: nota.urlDocumento, destinatario: acao.email });
    const estado = r.estado === "ENVIADO" ? "ENVIADA" : r.estado === "INCERTO" ? "EMAIL_INCERTO"
      : r.estado === "PENDENTE" && e.tentativas < 12 ? "EMAIL" : "PENDENCIA";
    await prisma.$transaction(async tx => {
      const atualizado = await tx.emissaoAluguel.updateMany({ where: { id: e.id, reserva, estado: "ENVIANDO" }, data: {
        ...liberar, motivo: r.motivo, estado, proximaEm: atraso(e.tentativas), envioId: r.provedorId,
        enviadoEm: estado === "ENVIADA" ? new Date() : null,
      } });
      if (atualizado.count) await tx.eventoFiscal.create({ data: { notaFiscalId: nota.id, usuarioId, tipo: "EMAIL_" + r.estado, mensagem: r.motivo } });
    });
    return;
  }

  // O estado TRANSMITINDO já foi gravado. Uma queda a partir daqui só admite GET.
  let retorno: RetornoFiscal;
  try {
    retorno = await chamarFocusFiscal(acao.tipo, nota.ambiente, nota.referencia, nota.emitenteCnpj,
      acao.tipo === "EMITIR" ? JSON.parse(nota.payload) : undefined, acao.propria);
  } catch {
    retorno = { status: "INCERTA", erroCodigo: "SEM_CONFIRMACAO", erroMensagem: "Consulte a referência original." };
  }
  await prisma.$transaction(async tx => {
    const atual = await tx.notaFiscalServico.findUniqueOrThrow({ where: { id: nota.id } });
    if (atual.lockEm?.getTime() !== acao.lockEm.getTime()) return;
    if (atual.status === "AUTORIZADA" && !["AUTORIZADA", "CANCELADA"].includes(retorno.status)) {
      await tx.notaFiscalServico.update({ where: { id: atual.id }, data: { lockEm: null, consultadoEm: new Date() } });
    } else {
      await registrarRetorno(tx, nota.id, retorno, usuarioId, acao.tipo === "EMITIR" ? "EMISSAO_AUTOMATICA" : "CONSULTA_AUTOMATICA");
    }
    const teste = retorno.status === "AUTORIZADA" && nota.ambiente === "HOMOLOGACAO";
    const pronto = retorno.status === "AUTORIZADA" && !!retorno.urlDocumento;
    const final = ["CANCELADA","REJEITADA"].includes(retorno.status);
    const estado = teste ? "TESTADA" : pronto ? "EMAIL" : final || e.tentativas >= 12 ? "PENDENCIA" : "CONSULTAR";
    const motivo = teste ? "Autorizada em homologação. Nenhum e-mail enviado." : pronto ? "Autorizada. E-mail na fila."
      : final ? "Nota " + retorno.status.toLowerCase() + ". Confira no provedor."
      : retorno.status === "AUTORIZADA" ? "Aguardando link seguro da nota." : "Aguardando confirmação da mesma referência.";
    await tx.emissaoAluguel.updateMany({ where: { id: e.id, reserva }, data: {
      ...liberar, estado, motivo, proximaEm: pronto ? new Date() : atraso(e.tentativas),
    } });
  });
}

export async function processarFilaFiscal(limite = 10) {
  if (process.env.FISCAL_FILA_ATIVA !== "1") return 0;
  const ativa = await prisma.automacaoFiscal.findUnique({ where: { id: "goiania" }, select: { ativa: true, ambiente: true } });
  if (!ativa?.ativa) return 0;
  let feitas = 0;
  for (let i = 0; i < limite; i++) {
    const e = await prisma.emissaoAluguel.findFirst({
      where: { ambiente: ativa.ambiente, estado: { in: automaticos }, proximaEm: { lte: new Date() },
        OR: [{ reserva: null }, { reservadoEm: { lt: aguardar(-180_000) } }] },
      orderBy: [{ proximaEm: "asc" }, { criadoEm: "asc" }],
    });
    if (!e) break;
    const reserva = randomUUID();
    const ganhou = await prisma.emissaoAluguel.updateMany({
      where: { id: e.id, estado: e.estado, reserva: e.reserva, atualizadoEm: e.atualizadoEm },
      data: { reserva, reservadoEm: new Date(), tentativas: { increment: 1 } },
    });
    if (!ganhou.count) continue;
    try { await executar(e, reserva); }
    catch (erro) {
      // Nunca repetir envio de e-mail cujo resultado se perdeu.
      const atual = await prisma.emissaoAluguel.findUniqueOrThrow({ where: { id: e.id } });
      const congelar = atual.estado === "ENVIANDO";
      const estado = congelar ? "EMAIL_INCERTO" : erro instanceof ErroFiscal || e.tentativas >= 12 ? "PENDENCIA" : atual.estado;
      const motivo = congelar ? "Confira se o provedor aceitou o e-mail." : erro instanceof ErroFiscal ? erro.message : "Processamento interrompido. Verifique o histórico da nota.";
      await prisma.emissaoAluguel.updateMany({ where: { id: e.id, reserva }, data: {
        ...liberar, estado, motivo, proximaEm: atraso(e.tentativas),
      } });
    }
    feitas++;
  }
  return feitas;
}

export function iniciarFilaFiscal() {
  let ocupado = false;
  const timer = setInterval(async () => {
    if (ocupado) return;
    ocupado = true;
    try { await processarFilaFiscal(); }
    catch { console.error("Processamento fiscal indisponível. A fila será consultada novamente."); }
    finally { ocupado = false; }
  }, 30_000);
  timer.unref();
}
