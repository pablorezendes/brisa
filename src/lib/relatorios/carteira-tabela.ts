import type { Relatorio } from "./tipos";

export type Tabela = Pick<Relatorio, "filtros" | "resumo" | "colunas" | "linhas">;
export const coluna = (titulo: string, largura: number, tipo: Tabela["colunas"][number]["tipo"] = "texto") =>
  ({ titulo, tipo, largura });
export const unitario = (titulo: string, largura: number) => ({ ...coluna(titulo, largura, "dinheiro"), subtotal: false });
export const linha = (...celulas: (string | number | null)[]) => ({ celulas, contabiliza: true });
export const numero = (rotulo: string, valor: number) => ({ rotulo, valor, tipo: "numero" as const });
export const dinheiro = (rotulo: string, valor: number) => ({ rotulo, valor, tipo: "dinheiro" as const });
export const percentual = (rotulo: string, valor: number | null) => ({ rotulo, valor, tipo: "percentual" as const });
export const taxa = (parte: number, total: number) => total > 0 ? Math.round(10000 * parte / total) / 100 : null;
