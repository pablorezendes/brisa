import type { Periodo } from "../dominio/periodo";
import { dataIntervaloFinanceiro } from "./periodo";
import { integraFinanceiro } from "./projecao-widesys";
import { BAIXA_ORIGEM_APOS_BRISA } from "./recebimentos-widesys-locais";
import type { LinhaUnificada } from "./tipos";

/** A projeção já descontou a parcela espelhada por baixa local. Somente
 * movimentos efetivos alteram o caixa. Baixas têm uma contagem à parte. */
export function apurarCaixaPeriodo(linhas: LinhaUnificada[], mes: string,
  periodo: Pick<Periodo, "de" | "ate"> | null, inicial: number | null) {
  let anterior = inicial;
  let entradas = 0, saidas = 0, qtdEntradas = 0, qtdSaidas = 0;
  let recebimentos = 0, pagamentos = 0, qtdRecebimentos = 0, qtdPagamentos = 0;
  const de = periodo?.de ?? mes + "-01";
  for (const l of linhas) {
    if (!integraFinanceiro(l) || l.estado !== "ATIVO" || l.cancelado) continue;
    if (l.dominio !== "MOVIMENTO" && l.dominio !== "BAIXA_RECEBER" && l.dominio !== "BAIXA_PAGAR") continue;
    const data = dataIntervaloFinanceiro(l);
    if (!data || (periodo ? data > periodo.ate : data.slice(0, 7) > mes)) continue;
    const valor = l.valor ?? 0;
    if (l.dominio === "MOVIMENTO") {
      if (!l.contabiliza || (l.natureza !== "ENTRADA" && l.natureza !== "SAIDA")) continue;
      if (data < de) {
        if (anterior !== null) anterior += l.natureza === "ENTRADA" ? valor : -valor;
      } else if (l.natureza === "ENTRADA") {
        entradas += valor;
        qtdEntradas++;
      } else {
        saidas += valor;
        qtdSaidas++;
      }
    } else if (data >= de && !l.motivos.includes(BAIXA_ORIGEM_APOS_BRISA)
      && (l.origem === "WIDESYS" || l.baixaLocalWidesys)) {
      if (l.dominio === "BAIXA_RECEBER") {
        recebimentos += valor;
        qtdRecebimentos++;
      } else {
        pagamentos += valor;
        qtdPagamentos++;
      }
    }
  }
  const variacao = entradas - saidas;
  return { anterior, entradas, saidas, qtdEntradas, qtdSaidas, variacao,
    final: anterior === null ? null : anterior + variacao,
    recebimentos, pagamentos, qtdRecebimentos, qtdPagamentos };
}
