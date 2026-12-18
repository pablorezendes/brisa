import type { AutomacaoFiscal, Prisma } from "@prisma/client";
import { chaveFiscal, hashFiscal } from "./dominio";

export type EventoAluguel = {
  origem: "RECEBIMENTO" | "CONTA_LEGADO" | "TITULO_WIDESYS";
  origemId: string;
  evento: "FATURAMENTO" | "QUITACAO";
  canal: "BRISA" | "SICOOB";
  data: string;
};
export type RegraContrato = {
  tipo: "ADMINISTRACAO" | "RESIDENCIAL" | "COMERCIAL";
  ibge: string; consumidorFinal: string; proprietarioId: string;
};
export type SelecaoFiscal = Record<string, RegraContrato>;
export type TributacaoLocacao = { indicador: string; cst: string; classificacao: string };

export function lerSelecao(json: string): SelecaoFiscal {
  try {
    const regras = JSON.parse(json);
    if (regras && typeof regras === "object" && !Array.isArray(regras)) return regras;
  } catch { /* Sem configuração válida não há emissão. */ }
  return {};
}

export function versaoRegra(config: AutomacaoFiscal, regra: RegraContrato) {
  return hashFiscal([config.configHash, config.ambiente, config.autorizadoPor, regra,
    regra.tipo === "ADMINISTRACAO" ? null : config.locacao]);
}

export function identificadorAluguel(e: Pick<EventoAluguel, "origemId"> & { origem: string }) {
  return "ALUGUEL/" + e.origem + "/" + e.origemId;
}

async function identificarContrato(tx: Prisma.TransactionClient, e: EventoAluguel) {
  if (e.origem === "RECEBIMENTO") {
    const r = await tx.recebimento.findUnique({ where: { id: e.origemId }, select: { contratoId: true } });
    return r && "BRISA:" + r.contratoId;
  }
  if (e.origem === "CONTA_LEGADO") {
    const r = await tx.contaReceberContratoLegado.findUnique({ where: { id: e.origemId }, select: { contratoLegadoId: true } });
    return r && "WIDESYS:" + r.contratoLegadoId;
  }
  const t = await tx.tituloFinanceiroLegado.findUnique({ where: { id: e.origemId }, select: { contratoLegadoId: true } });
  if (!t?.contratoLegadoId) return null;
  const c = await tx.contratoLegado.findUnique({
    where: { origem_legadoId: { origem: "WIDESYS", legadoId: t.contratoLegadoId } }, select: { id: true },
  });
  return c && "WIDESYS:" + c.id;
}

/** Dentro da transação financeira. Nenhuma chamada de rede e nenhum novo movimento.
 * Faturamento e liquidação (inclusive LIQUI) têm a mesma identidade fiscal. */
export async function registrarEventoDeAluguel(tx: Prisma.TransactionClient, e: EventoAluguel) {
  const regra = await tx.automacaoFiscal.findUnique({ where: { id: "goiania" } });
  if (!regra?.ativa) return;
  const contrato = await identificarContrato(tx, e);
  if (!contrato) return;
  const selecao = lerSelecao(regra.contratos)[contrato];
  if (!selecao) return;
  const config = await tx.configuracaoFiscal.findUnique({ where: { id: "goiania" } });
  if (!config || config.ambiente !== regra.ambiente || !config.habilitada) return;
  const chave = chaveFiscal(config, identificadorAluguel(e));
  await tx.emissaoAluguel.upsert({
    where: { chave }, update: {},
    create: { ...e, chave, contrato, ambiente: regra.ambiente, regraHash: versaoRegra(regra, selecao),
      reservadoEm: null, enviadoEm: null },
  });
}
