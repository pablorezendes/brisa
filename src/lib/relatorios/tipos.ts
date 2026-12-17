/** Datas em ISO civil, dinheiro sempre em centavos, inclusive no resumo. */
export type Relatorio = {
  titulo: string;
  periodo: string;
  filtros: string;
  emitidoEm: string;
  resumo: { rotulo: string; valor: number | null }[];
  colunas: { titulo: string; tipo: "texto" | "data" | "dinheiro" | "saldo"; largura: number }[];
  linhas: { celulas: (string | number | null)[]; contabiliza: boolean }[];
};
