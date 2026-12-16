import { carteiraIrrestrita, pode, type PoliticaAcesso } from "../acesso/politica";
import type { LinhaUnificada } from "../unificacao/tipos";
import { BAIXA_ORIGEM_APOS_BRISA } from "../unificacao/recebimentos-widesys-locais";

export const FORMAS_PAGAMENTO = {
  PIX: "Pix", BOLETO: "Boleto", TRANSFERENCIA: "Transferência",
  DINHEIRO: "Dinheiro", CARTAO_CREDITO: "Cartão de crédito", CARTAO_DEBITO: "Cartão de débito",
};

export type EstadoPagamento = {
  erro?: string;
  coincidencias?: {
    assinatura: string;
    opcoes: { id: string; descricao: string }[];
    repeticao: boolean;
  };
};

export function temAcessoPagamento(acesso: PoliticaAcesso) {
  return ["ADMINISTRADOR", "FINANCEIRO"].includes(acesso.perfil) && carteiraIrrestrita(acesso)
    && pode(acesso, "financeiro.ver") && pode(acesso, "cadastros.sensiveis")
    && pode(acesso, "despesas.ver") && pode(acesso, "despesas.editar")
    && pode(acesso, "caixa.ver") && pode(acesso, "caixa.editar");
}

export function podePagarWidesys(item: LinhaUnificada, acesso: PoliticaAcesso) {
  return item.dominio === "PAGAR" && item.origem === "WIDESYS"
    && item.estado === "ATIVO" && item.contabiliza && !item.informativo && !item.cancelado
    && (item.aberto ?? 0) > 0 && !item.avisos.includes(BAIXA_ORIGEM_APOS_BRISA)
    && (!item.restrito || acesso.perfil === "ADMINISTRADOR") && temAcessoPagamento(acesso);
}
