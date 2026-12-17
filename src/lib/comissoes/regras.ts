import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { filtroGovernanca } from "@/lib/governanca/filtros";
import { mesValido } from "@/lib/relatorios/fluxo";
import { lerPercentual } from "./percentual";

type Banco = Prisma.TransactionClient;

export async function empreendimentosAtivos(tx: Banco) {
  return tx.empreendimento.findMany({
    where: { ativo: true, ...await filtroGovernanca(tx, "EMPREENDIMENTO") },
    select: { id: true, nome: true }, orderBy: { nome: "asc" },
  });
}

// Uma leitura por lote, inclusive quando há mais de um mês ou contrato.
export async function carregarRegras(tx: Banco) {
  const [gerais, regras] = await Promise.all([
    tx.parametroComissao.findMany({ orderBy: { vigencia: "desc" } }),
    tx.regraComissao.findMany({ orderBy: [{ vigencia: "desc" }, { empreendimentoId: "asc" }] }),
  ]);
  const porEmpreendimento = new Map<string, typeof regras>();
  for (const regra of regras) {
    const lista = porEmpreendimento.get(regra.empreendimentoId) ?? [];
    lista.push(regra);
    porEmpreendimento.set(regra.empreendimentoId, lista);
  }
  function padrao(mes: string) {
    return gerais.find(g => g.vigencia <= mes);
  }
  function resolver(id: string, mes: string) {
    const lista = porEmpreendimento.get(id) ?? [];
    const regra = lista.find(r => r.vigencia <= mes);
    const proxima = lista.findLast(r => r.vigencia > mes);
    const geral = padrao(mes);
    return {
      taxaBps: regra?.taxaBps ?? geral?.taxaBps ?? 1000,
      propria: regra?.taxaBps != null,
      vigencia: regra?.taxaBps != null ? regra.vigencia : [geral?.vigencia, regra?.vigencia].sort().filter(Boolean).at(-1) ?? null,
      proxima: proxima?.vigencia ?? null,
    };
  }
  return { resolver, padrao, versao: createHash("sha256").update(JSON.stringify([gerais, regras])).digest("hex") };
}

export async function consultarPainelRegras(tx: Banco, mes: string) {
  const [empreendimentos, regras, fechamento] = await Promise.all([
    empreendimentosAtivos(tx), carregarRegras(tx),
    tx.fechamentoMensal.findUnique({ where: { mesLancamento: mes }, select: { id: true } }),
  ]);
  const linhas = empreendimentos.map(e => ({ ...e, ...regras.resolver(e.id, mes) }));
  const versao = createHash("sha256").update(JSON.stringify([mes, linhas, regras.versao])).digest("hex");
  return { mes, linhas, versao, padrao: regras.padrao(mes)?.taxaBps ?? 1000, fechado: Boolean(fechamento) };
}

export type PainelRegras = Awaited<ReturnType<typeof consultarPainelRegras>>;
export type AlteracaoTaxa = { id: string; percentual: string | null };

export async function salvarRegras(tx: Banco, usuarioId: string, mes: string, versao: string, alteracoes: AlteracaoTaxa[]) {
  const usuario = await tx.usuario.findUnique({ where: { id: usuarioId }, select: { ativo: true, perfil: true } });
  if (!usuario?.ativo || usuario.perfil !== "ADMINISTRADOR") return { erro: "Apenas administradores podem alterar as regras." };
  if (!mesValido(mes)) return { erro: "Selecione uma competência válida." };
  const painel = await consultarPainelRegras(tx, mes);
  if (painel.fechado) return { erro: "Esta competência está fechada. Escolha um mês aberto." };
  if (versao !== painel.versao) return { erro: "As regras mudaram. Atualize a tela antes de salvar." };
  if (!Array.isArray(alteracoes) || !alteracoes.length || alteracoes.length > painel.linhas.length) return { erro: "Confira os empreendimentos selecionados." };
  const ids = new Set<string>();
  const ajustes = [];
  for (const item of alteracoes) {
    const atual = painel.linhas.find(l => l.id === item?.id);
    if (!atual || ids.has(item.id)) return { erro: "Há empreendimentos repetidos ou indisponíveis." };
    ids.add(item.id);
    const taxaBps = item.percentual === null ? null : typeof item.percentual === "string" ? lerPercentual(item.percentual) : undefined;
    if (taxaBps === undefined) return { erro: "Use um percentual de 0 a 100 com até duas casas decimais." };
    if (taxaBps !== (atual.propria ? atual.taxaBps : null)) ajustes.push({ empreendimentoId: item.id, anteriorBps: atual.taxaBps, taxaBps });
  }
  // Valida todo o lote antes de gravar. Nunca altera taxas já salvas nos títulos.
  for (const { empreendimentoId, taxaBps, anteriorBps } of ajustes) {
    const chave = { empreendimentoId, vigencia: mes };
    await tx.regraComissao.upsert({
      where: { empreendimentoId_vigencia: chave }, create: { ...chave, taxaBps, usuarioId }, update: { taxaBps, usuarioId },
    });
    await tx.eventoRegraComissao.create({ data: { ...chave, anteriorBps, novaTaxaBps: taxaBps, usuarioId } });
  }
  return { quantidade: ajustes.length };
}
