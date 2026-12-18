"use server";

import { revalidatePath } from "next/cache";
import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { exigirAcessoComissoes } from "@/lib/autorizacao";
import { prisma } from "@/lib/db";
import { salvarRegras, type AlteracaoTaxa } from "@/lib/comissoes/regras";
import { salvarHistorico } from "@/lib/comissoes/historico";
import type { EscolhaHistorico } from "@/lib/comissoes/historico-tipos";

export async function revisarHistorico(escolhas: EscolhaHistorico[]): Promise<{ erro?: string; quantidade?: number }> {
  const acesso = await exigirPermissaoAcesso("comissoes.ver", { global: true });
  await exigirAcessoComissoes();
  try {
    const resultado = await prisma.$transaction(tx => salvarHistorico(tx, acesso.usuarioId, escolhas), { timeout: 45000 });
    if (!resultado.erro) revalidatePath("/financeiro/comissoes");
    return resultado;
  } catch {
    return { erro: "Não foi possível registrar a revisão. Atualize a página e confira a situação dos títulos." };
  }
}

export async function gravarTaxas(mes: string, versao: string, alteracoes: AlteracaoTaxa[]) {
  const acesso = await exigirPermissaoAcesso("comissoes.ver", { global: true });
  await exigirAcessoComissoes();
  if (typeof mes !== "string" || typeof versao !== "string") return { erro: "Confira a competência e atualize a tela." };
  const resultado = await prisma.$transaction(tx => salvarRegras(tx, acesso.usuarioId, mes, versao, alteracoes), { timeout: 15000 });
  if (!resultado.erro) revalidatePath("/financeiro/comissoes");
  return resultado;
}
