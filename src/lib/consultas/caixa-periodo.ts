import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { interpretarResumoLoteOperacao } from "../dominio/auditoria-widesys";
import { saldosDaCaptura } from "./operacao-widesys";

export async function saldoInicialDasContas() {
  return (await baseSaldosContas(prisma))?.consolidado.anterior ?? null;
}

export async function baseSaldosContas(db: Prisma.TransactionClient) {
  const lote = await db.importacaoLegadoLote.findFirst({
    where: { origem: "WIDESYS", itens: { some: { escopo: "MOVIMENTO" } } },
    orderBy: [{ capturadoEm: "desc" }, { iniciadoEm: "desc" }],
    select: { id: true, capturadoEm: true, status: true, totalProcessado: true, totalEsperado: true, resumo: true },
  });
  if (!lote || !["CONCLUIDO", "QUARENTENA"].includes(lote.status)
    || lote.totalProcessado !== lote.totalEsperado) return null;
  const fonte = interpretarResumoLoteOperacao(lote.resumo).reconciliacao.MOVIMENTO;
  if (!fonte) return null;
  return saldosDaCaptura(lote, { ...fonte, quantidadeFonte: fonte.quantidade }, "desdeInicio", db);
}
