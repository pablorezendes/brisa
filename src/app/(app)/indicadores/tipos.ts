export type Formato = "area" | "linhas" | "colunas" | "misto" | "barras" | "rosca" | "pizza" | "empilhado" | "tabela";
export type Unidade = "brl" | "numero" | "percentual";
export type Destaque = { nome: string; valor: number | null; unidade: Unidade };
/** Dinheiro em centavos. Percentuais de 0 a 100. Apenas dados agregados. */
export type Indicador = {
  id: string;
  grupo: string;
  titulo: string;
  criterio: string;
  periodo: string;
  destaques: Destaque[];
  unidade: Unidade;
  series: string[];
  pontos: { nome: string; valores: (number | null)[] }[];
  formatos: Formato[];
  vazio?: boolean;
};
