import type { Formato, Indicador, Unidade } from "./tipos";
import { formatarBRL } from "@/lib/dominio/dinheiro";

export const nomes: Record<Formato, string> = {
  area: "Área", linhas: "Linhas", colunas: "Colunas", misto: "Misto", barras: "Barras",
  rosca: "Rosca", pizza: "Pizza", empilhado: "Empilhado", tabela: "Tabela",
};

export type Tema = "noite" | "dia";
export type Roteiro = { ids: string[]; formatos: Partial<Record<string, Formato>>; tema: Tema };

export function montarRoteiro(lista: Indicador[], texto?: string | null): Roteiro {
  const porId = new Map(lista.map(i => [i.id, i]));
  const padrao = ["fluxo", "recebimentos", "pagamentos", "atrasos", "empreendimentos", "ocupacao"]
    .filter(id => porId.has(id) && !porId.get(id)?.vazio);
  const inicial: Roteiro = { ids: padrao.length ? padrao : lista.filter(i => !i.vazio).slice(0, 4).map(i => i.id), formatos: {}, tema: "noite" };
  if (!inicial.ids.length && lista.length) inicial.ids.push(lista[0].id);
  if (!texto) return inicial;
  try {
    const dados: Roteiro = JSON.parse(texto);
    if (!Array.isArray(dados.ids)) return inicial;
    const ids = [...new Set(dados.ids.filter(id => porId.has(id)))];
    if (!ids.length) return inicial;
    const formatos: Roteiro["formatos"] = {};
    for (const item of lista) {
      const formato = dados.formatos?.[item.id];
      if (formato && item.formatos.includes(formato)) formatos[item.id] = formato;
    }
    return { ids, formatos, tema: dados.tema === "dia" ? "dia" : "noite" };
  } catch {
    return inicial;
  }
}

export function mover(ids: string[], de: number, para: number): string[] {
  if (de < 0 || para < 0 || de >= ids.length || para >= ids.length || de === para) return ids;
  const nova = [...ids];
  nova.splice(para, 0, ...nova.splice(de, 1));
  return nova;
}

export function exibir(valor: number | null, unidade: Unidade) {
  if (valor === null) return "—";
  if (unidade === "brl") return formatarBRL(valor);
  if (unidade === "percentual") return valor.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%";
  return valor.toLocaleString("pt-BR");
}
