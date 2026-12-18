import "server-only";
import type { Prisma } from "@prisma/client";
import { REPASSE_MISTO, SEM_ALUGUEL_EXPLICITO, tarifaIntegral, type ComposicaoWidesys } from "./composicao-widesys";
import { identificarEmpreendimento, rotulo } from "./empreendimento-widesys";

type Titulo = Parameters<typeof tarifaIntegral>[0] & {
  legadoId: string; pessoaLegadoId: string | null; contrapartePapelOrigem: string | null;
  contratoLegadoId: string | null; pagamento: string | null; vencimento: string | null;
  valorPago: number | null; situacaoNormalizada: string;
};
type Contrato = {
  id: string; legadoId: string; plano: string | null; imovelLegadoId: string | null;
  inicio: string | null; fim: string | null; valorLocacao: number | null; statusImportacao: string;
  partes: { pessoaLegadoId: string | null; papel: string; statusImportacao: string }[];
};
type Imovel = NonNullable<Parameters<typeof identificarEmpreendimento>[1]> & { id: string };
type Ativos = Parameters<typeof identificarEmpreendimento>[2];

function mesmoPagador(snapshot: string, id: string) {
  try {
    const ids = JSON.parse(snapshot)?.campos?.sacado_id;
    return Array.isArray(ids) && ids.length === 1 && ids[0] === id;
  } catch {
    return false;
  }
}

// Uma entrada compartilhada, estornada, excluída ou com dados conflitantes não
// comprova a quitação. Não há soma de título + baixa + movimento.
export async function verificarBaixas(tx: Prisma.TransactionClient, candidatos: Titulo[], bloqueados: Set<string>) {
  const confirmadas = new Map<string, string>();
  if (!candidatos.length) return confirmadas;
  const baixas = await tx.baixaFinanceiraLegado.findMany({
    where: { origem: "WIDESYS", statusImportacao: { not: "AUSENTE_NA_FONTE" }, estornada: false },
    select: { id: true, escopo: true, tituloEscopo: true, tituloLegadoId: true, movimentoLegadoId: true,
      contaBancariaLegadoId: true, dataPagamento: true, valor: true, statusImportacao: true, natureza: true },
  });
  const ids = new Set(candidatos.map(t => t.legadoId));
  const porTitulo = new Map<string, typeof baixas>();
  const usos = new Map<string, number>();
  for (const b of baixas) {
    if (b.movimentoLegadoId) usos.set(b.movimentoLegadoId, (usos.get(b.movimentoLegadoId) ?? 0) + 1);
    if (ids.has(b.tituloLegadoId) && b.tituloEscopo === "TITULO_RECEBER") {
      const lista = porTitulo.get(b.tituloLegadoId) ?? [];
      lista.push(b);
      porTitulo.set(b.tituloLegadoId, lista);
    }
  }
  const movimentos = await tx.movimentoFinanceiroLegado.findMany({
    where: { origem: "WIDESYS", escopo: "MOVIMENTO", natureza: "ENTRADA", statusImportacao: "STAGING",
      legadoId: { in: Array.from(porTitulo.values()).flat().flatMap(b => b.movimentoLegadoId ?? []) } },
    select: { id: true, legadoId: true, tituloEscopo: true, tituloLegadoId: true, valor: true, dataMovimento: true,
      contaBancariaLegadoId: true, planoContaRotulo: true, snapshot: true },
  });
  const porId = new Map(movimentos.map(m => [m.legadoId, m]));
  for (const t of candidatos) {
    const lista = porTitulo.get(t.legadoId);
    if (!t.pessoaLegadoId || t.contrapartePapelOrigem !== "INQUILINO" || lista?.length !== 1 || !t.pagamento || !t.valorPago) continue;
    const b = lista[0];
    if (!b.movimentoLegadoId || usos.get(b.movimentoLegadoId) !== 1 || b.escopo !== "BAIXA_RECEBER"
      || b.natureza !== "RECEBIMENTO" || b.statusImportacao !== "STAGING" || bloqueados.has("TITULO:WIDESYS:BAIXA_RECEBER:" + b.id)
      || b.valor !== t.valorPago || b.dataPagamento !== t.pagamento || !b.contaBancariaLegadoId) continue;
    const m = porId.get(b.movimentoLegadoId);
    if (!m || bloqueados.has("MOVIMENTO_LEGADO:" + m.id) || bloqueados.has("TITULO:WIDESYS:MOVIMENTO:" + m.id)
      || (m.tituloLegadoId && m.tituloLegadoId !== t.legadoId) || (m.tituloEscopo && m.tituloEscopo !== b.tituloEscopo)
      || m.valor !== b.valor || m.dataMovimento !== b.dataPagamento || m.contaBancariaLegadoId !== b.contaBancariaLegadoId
      || !t.planoContaRotulo || rotulo(m.planoContaRotulo) !== rotulo(t.planoContaRotulo)
      || !mesmoPagador(m.snapshot, t.pessoaLegadoId)) continue;
    confirmadas.set(t.legadoId, m.legadoId);
  }
  return confirmadas;
}

type Prova = {
  evidencia: string; imovel?: string | null; empreendimentoId?: string; motivo?: string;
  resultado?: "ALUGUEL" | "TARIFA" | "CONFERIR_BASE";
  referencia?: (string | number | null)[];
};

function inquilino(c: Contrato, t: Titulo) {
  return c.statusImportacao === "STAGING" && !!c.inicio && !!t.vencimento && c.inicio <= t.vencimento
    && (!c.fim || t.vencimento <= c.fim) && c.partes.some(p => p.papel === "INQUILINO"
      && p.statusImportacao === "STAGING" && !!t.pessoaLegadoId && p.pessoaLegadoId === t.pessoaLegadoId);
}

export function cruzarPendencia(t: Titulo, comp: ComposicaoWidesys, movimento: string, contratos: Map<string, Contrato>,
  imoveis: Map<string, Imovel>, ativos: Ativos, bloqueados: Set<string>): Prova {
  const plano = rotulo(t.planoContaRotulo);
  const entrada = "A baixa e a entrada nº " + movimento + " confirmam o recebimento.";
  const quitado = t.situacaoNormalizada === "PAGO" && t.valorPago === t.valorDevido;
  if (!t.contratoLegadoId && quitado && comp.motivo === SEM_ALUGUEL_EXPLICITO && tarifaIntegral(t)) {
    return { resultado: "TARIFA", evidencia: entrada, motivo: "O detalhe da cobrança identifica somente administração de tarifa bancária." };
  }

  const direto = t.contratoLegadoId ? contratos.get(t.contratoLegadoId) : null;
  const candidatos = direto ? [direto] : [...contratos.values()].filter(c => inquilino(c, t));
  const simples = { evidencia: entrada };
  if (t.contratoLegadoId && !direto || !candidatos.length) return simples;
  if (candidatos.some(c => !inquilino(c, t) || bloqueados.has("CONTRATO_LEGADO:" + c.id))) return simples;
  const c = candidatos[0];
  if (!c.imovelLegadoId || !candidatos.every(outro => outro.imovelLegadoId === c.imovelLegadoId)) return simples;
  const imovel = imoveis.get(c.imovelLegadoId);
  if (!imovel || bloqueados.has("IMOVEL_LEGADO:" + imovel.id)) return simples;

  const evidencia = entrada + (direto ? " O contrato nº " + c.legadoId + " confirma o imóvel e o inquilino."
    : " O imóvel foi identificado pelos contratos do inquilino vigentes no vencimento.");
  const referencia = [movimento, c.legadoId, c.imovelLegadoId, c.valorLocacao];
  if (!direto) {
    // Um avulso pode reunir aluguel e repasses de outra cobrança. Mesmo quando
    // há um só imóvel, o vínculo cadastral sozinho não comprova a base.
    const grupo = plano === "CASA RUA 09" ? "ALUGUEL CASA RUA 09" : plano;
    if (!candidatos.every(v => rotulo(v.plano) === grupo)) return simples;
    const vinculo = identificarEmpreendimento(grupo, imovel, ativos, c.plano);
    if (!vinculo.id) return simples;
    return { evidencia, resultado: "CONFERIR_BASE", referencia, imovel: imovel.nome, empreendimentoId: vinculo.id,
      motivo: "Imóvel identificado. Confirme a parte de aluguel do recebimento avulso e se ele já consta em outra cobrança." };
  }
  if (!quitado || !comp.aluguel || comp.aluguel !== c.valorLocacao || comp.abatimento) return { evidencia };
  const generico = rotulo(c.plano) === "LOCACAO" && !comp.motivo
    && plano === "ALUGUEL ARMANDO DE GODOY" && /^ARMANDO DE GODO[IY] - SALA \d+$/.test(rotulo(imovel.nome));
  const misto = comp.motivo === REPASSE_MISTO && comp.outros > 0 && rotulo(c.plano) === plano;
  if (!generico && !misto) return { evidencia };
  const vinculo = identificarEmpreendimento(plano, imovel, ativos, generico ? null : c.plano);
  if (!vinculo.id) return { evidencia };
  return { evidencia, referencia, empreendimentoId: vinculo.id, resultado: "ALUGUEL",
    motivo: misto ? "Aluguel confirmado pelo contrato. A parcela conjunta de IPTU e condomínio ficou integralmente fora da base."
      : "O contrato usa o plano geral de locação. Imóvel, aluguel contratado, baixa e entrada confirmam o título." };
}
