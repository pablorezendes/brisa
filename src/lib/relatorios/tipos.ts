import type { PermissaoAcesso } from "../acesso/politica";

export type ModeloRelatorio = {
  id:string;
  titulo:string;
  descricao:string;
  grupo:string;
  permissoes:PermissaoAcesso[];
  modo:"periodo"|"atual"|"ate"|"mensal";
};
export type TipoValor = "dinheiro" | "numero" | "percentual";
/** Datas civis ISO, dinheiro em centavos e percentuais em pontos (95 = 95%). */
export type Relatorio = {
  secao?: string;
  titulo: string;
  periodo: string;
  filtros: string;
  emitidoEm: string;
  resumo: { rotulo: string; valor: number | null; tipo?: TipoValor }[];
  colunas: { titulo: string; tipo: "texto" | "data" | TipoValor | "saldo"; largura: number; subtotal?: boolean }[];
  linhas: { celulas: (string | number | null)[]; contabiliza: boolean }[];
};
