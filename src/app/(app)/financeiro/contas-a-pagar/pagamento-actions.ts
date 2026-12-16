"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { campoLancamento, valorLancamento } from "@/lib/dominio/lancamento-manual";
import { retornoFinanceiroComMensagem } from "@/lib/interface/contexto-financeiro";
import { voltarParaContas } from "@/lib/interface/retorno-nova-conta";
import type { EstadoPagamento } from "@/lib/pagamentos-widesys/regras";
import { pagarTituloWidesys } from "@/lib/pagamentos-widesys/servico";

export async function registrarPagamentoWidesys(
  tituloId: string, id: string, saldoEsperado: number, retorno: string, _anterior: EstadoPagamento, form: FormData,
): Promise<EstadoPagamento> {
  const acesso = await exigirPermissaoAcesso("despesas.editar", { global: true });
  await exigirPermissaoAcesso("caixa.editar", { global: true });
  const resultado = await pagarTituloWidesys(prisma, acesso.usuarioId, {
    tituloId, id, saldoEsperado, valor: valorLancamento(campoLancamento(form, "valor")) ?? 0,
    dataPagamento: campoLancamento(form, "dataPagamento"), via: campoLancamento(form, "via"),
    somenteVincular: form.has("somenteVincular"), escolha: campoLancamento(form, "escolha"),
    assinatura: campoLancamento(form, "assinatura"),
  });
  if (!resultado.concluido) return resultado;
  const ok = {
    NOVO: "Pagamento registrado. O saldo da conta foi atualizado e uma saída foi lançada no caixa.",
    VINCULADO: "Pagamento vinculado à saída que já estava no caixa. O saldo da conta foi atualizado.",
    REPETIDO: "Este pagamento já estava registrado. Nenhuma outra saída foi criada.",
  }[resultado.concluido];
  const lista = voltarParaContas("/financeiro/contas-a-pagar", retorno);
  revalidatePath("/", "layout");
  redirect(retornoFinanceiroComMensagem(lista, { ok }) ?? lista);
}
