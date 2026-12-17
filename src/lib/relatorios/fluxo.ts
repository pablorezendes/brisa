import { dataValida, formatarDataCurta } from "../dominio/periodo";
import { formatarCompetencia } from "../dominio/normalizacao";

export type MovimentoFluxo = {
  id: string; data: string; hora: string; conta: string; valor: number;
  plano: string | null; documento: string | null; pessoa: string | null; forma: string | null;
};
export type ContaFluxo = { id: string; nome: string; base: number | null };
export type JanelaFluxo = { de: string; ate: string; conta: string };

export function mesValido(mes: string) {
  return /^(?:19\d{2}|20\d{2}|2100)-(0[1-9]|1[0-2])$/.test(mes);
}
export function diasDoMes(mes: string) {
  const [ano, m] = mes.split("-").map(Number);
  return { de: mes + "-01", ate: mes + "-" + new Date(Date.UTC(ano, m, 0)).getUTCDate() };
}

export function janelaFluxo(params: URLSearchParams): JanelaFluxo | null {
  const conta = params.get("conta") || "todas";
  const mes = params.get("mes");
  if (mes) return mesValido(mes) && !params.get("de") && !params.get("ate") ? { ...diasDoMes(mes), conta } : null;
  const de = params.get("de"), ate = params.get("ate");
  if (!dataValida(de) || !dataValida(ate) || de > ate) return null;
  return { de, ate, conta };
}

export function rotuloJanela({de, ate}: JanelaFluxo) {
  const mes = de.slice(0,7);
  return diasDoMes(mes).de === de && diasDoMes(mes).ate === ate ? formatarCompetencia(mes)
    : formatarDataCurta(de) + " a " + formatarDataCurta(ate);
}

/** O saldo base é o do cadastro na origem. Entram apenas movimentos efetivos, uma vez.
 * Abertura desconhecida continua nula, mesmo se o movimento líquido for zero. */
export function apurarFluxo(movimentos: MovimentoFluxo[], conta: ContaFluxo, periodo: JanelaFluxo) {
  let inicial = conta.base;
  const noPeriodo: MovimentoFluxo[] = [];
  let semConta = 0;
  for (const m of movimentos) {
    if (m.data > periodo.ate) continue;
    if (m.conta === "sem") semConta++;
    if (conta.id !== "todas" && m.conta !== conta.id) continue;
    if (m.data < periodo.de) {
      if (inicial !== null) inicial += m.valor;
    } else noPeriodo.push(m);
  }
  noPeriodo.sort((a,b) => a.data.localeCompare(b.data) || a.hora.localeCompare(b.hora)
    || a.id.localeCompare(b.id, "pt-BR", { numeric: true }));
  let saldo = inicial, entradas = 0, saidas = 0;
  const linhas = noPeriodo.map(m => {
    if (saldo !== null) saldo += m.valor;
    if (m.valor >= 0) entradas += m.valor;
    else saidas -= m.valor;
    return { ...m, saldo };
  });
  return { inicial, entradas, saidas, variacao: entradas - saidas, final: saldo, linhas, semConta };
}

export function lerCamposMovimento(snapshot: string) {
  try {
    const campos = JSON.parse(snapshot)?.campos;
    const texto = (k: string) => {
      const v = campos?.[k];
      const s = Array.isArray(v) ? v[0] : v;
      return typeof s === "string" ? s.trim() || null : null;
    };
    return {
      pessoa: texto("origem_destino_ordenar_tabela_por_origem_destino"),
      forma: texto("forma_de_pagamento_ordenar_tabela_por_forma_de_pagamento"),
      hora: texto("data_lancamento")?.match(/\b\d{2}:\d{2}:\d{2}\b/)?.[0] ?? "",
    };
  } catch { return null; }
}
