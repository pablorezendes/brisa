import { carteiraIrrestrita, pode, type PoliticaAcesso } from "@/lib/acesso/politica";
import { contextoFinanceiro, retornoFinanceiroComMensagem, validarRetornoFinanceiro } from "./contexto-financeiro";

type ListaContas = "/financeiro/contas-a-pagar" | "/recebimentos";

export function voltarParaContas(base: ListaContas, voltar: unknown) {
  const destino = validarRetornoFinanceiro(voltar);
  if (!destino) return base;
  const url = new URL(destino, "http://brisa.local");
  const mesmaListaReceber = base === "/recebimentos" && url.pathname === "/financeiro/contas-a-receber";
  if (url.pathname !== base && !mesmaListaReceber) return base;
  return contextoFinanceiro(url.pathname, Object.fromEntries(url.searchParams))?.retorno ?? base;
}

export function aposSalvarConta(base: ListaContas, acesso: PoliticaAcesso, mes: string, chave: string, ok: string) {
  const lista = contextoFinanceiro(base, { mes });
  if (!lista) return base;
  const detalhe = carteiraIrrestrita(acesso) && pode(acesso, "unificacao.ver") && pode(acesso, "cadastros.sensiveis");
  const destino = detalhe ? lista.hrefDetalhe(chave) : lista.retorno;
  return retornoFinanceiroComMensagem(destino, { ok }) ?? lista.retorno;
}
