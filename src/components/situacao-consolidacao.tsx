import type { LinhaUnificada } from "@/lib/unificacao/tipos";

type Situacao = Pick<LinhaUnificada, "estado" | "contabiliza" | "dominio" | "cancelado" | "informativo" | "conferidoManualmente" | "conferidoPorRegra" | "conferidoNaOrigem">;

/** Origem responde de onde veio; esta mensagem responde o efeito da decisão. */
export function explicarConsolidacao(item: Situacao): string {
  if (["PESSOA", "IMOVEL", "CONTRATO", "PARAMETRO"].includes(item.dominio)) {
    if (item.estado === "PENDENTE") return "Sem vínculo confirmado com outro cadastro.";
    if (item.estado === "REVISAR") return "O cadastro de origem mudou desde o último vínculo.";
  }
  if (item.conferidoNaOrigem && ["PENDENTE", "REVISAR"].includes(item.estado)) return "O vínculo com outro registro do Brisa aguarda revisão. Ainda fora dos totais.";
  if (item.estado === "VINCULADO") return item.conferidoManualmente ? "Conferido e vinculado ao registro principal. Não soma novamente." : "Representado pelo registro principal. Não soma novamente.";
  if (item.estado === "QUARENTENA") return "Dados inconsistentes: confira a origem. Fora dos totais.";
  if (item.estado === "REVISAR") return "A decisão precisa de nova conferência. Fora dos totais.";
  if (item.estado === "AUSENTE") return "Ausente na captura atual. Fora dos totais.";
  if (item.estado === "PENDENTE") return "Aguardando conferência: verifique possíveis correspondências antes de incluir. Fora dos totais.";
  if (item.cancelado) return "Registro cancelado. Não entra nos totais.";
  if (item.informativo || !item.contabiliza) return item.conferidoManualmente ? "Conferido para consulta. Não soma valores novamente." : "Disponível para consulta. Não soma valores novamente.";
  if (item.conferidoManualmente) return ["RECEBER", "PAGAR", "MOVIMENTO"].includes(item.dominio)
    ? "Conferido e incluído nos totais."
    : "Cadastro conferido e disponível na operação. A origem permanece identificada.";
  if (item.conferidoNaOrigem) return ["RECEBER", "PAGAR", "MOVIMENTO"].includes(item.dominio)
    ? "Incluído uma única vez nos totais."
    : "Disponível para consulta.";
  if (item.conferidoPorRegra) return "Conferido pela regra: valores totais diferentes. Incluído nos totais.";
  return ["RECEBER", "PAGAR", "MOVIMENTO"].includes(item.dominio)
    ? "Incluído automaticamente nos totais. Ainda não foi conferido manualmente."
    : "Cadastro disponível na operação. A origem permanece identificada.";
}

export function ImpactoConsolidacao({ item, className = "" }: { item: Situacao; className?: string }) {
  return <p className={`text-xs leading-relaxed text-tinta-suave ${className}`}>{explicarConsolidacao(item)}</p>;
}
