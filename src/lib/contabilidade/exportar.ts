import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { formatarCompetencia } from "../dominio/normalizacao";
import { formatarDataCurta } from "../dominio/periodo";
import { mesValido } from "../relatorios/fluxo";
import type { Relatorio } from "../relatorios/tipos";
import type { Tabela } from "./livros";

function textoCsv(s: string) {
  // Uma linha física por registro. Neutralizar também prefixos invisíveis e
  // variantes de largura cheia sem converter os códigos do plano em números.
  const texto = s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim();
  const formula = /^[\p{Cf}\s]*[=+@-]/u.test(texto.normalize("NFKC"));
  return '"' + (formula ? "'" : "") + texto.replaceAll('"', '""') + '"';
}

function centavosCsv(valor: number) {
  const centavos = Math.abs(valor);
  return (valor < 0 ? "-" : "") + Math.trunc(centavos / 100) + "," + String(centavos % 100).padStart(2, "0");
}

function gerarCsv(tabela: Tabela, mes: string, situacao: string): Uint8Array<ArrayBuffer> {
  const periodo = mes.slice(5) + "/" + mes.slice(0, 4);
  const cabecalho = ["Empresa e situação", "Competência", ...tabela.colunas.map(c => c.titulo)];
  if (!tabela.linhas.length) {
    // Preserva a identificação sem inventar uma partida em meses vazios.
    cabecalho[0] += " · " + situacao;
    cabecalho[1] += " · " + periodo;
  }
  const linhas = [cabecalho.map(textoCsv).join(";")];
  const contexto = [textoCsv(situacao), textoCsv(periodo)];
  for (const { celulas } of tabela.linhas) {
    const campos = celulas.map((v, i) => {
      if (v == null) return "";
      if (typeof v === "number") return centavosCsv(v);
      return textoCsv(tabela.colunas[i].tipo === "data" ? formatarDataCurta(v) : v);
    });
    linhas.push([...contexto, ...campos].join(";"));
  }
  return new TextEncoder().encode("\uFEFF" + linhas.join("\r\n") + "\r\n");
}

export async function arquivoLivro(
  tabela: Tabela, mes: string, situacao: string, formato: "pdf" | "xlsx" | "csv",
): Promise<Uint8Array<ArrayBuffer>> {
  if (!mesValido(mes) || !situacao.trim()) throw new Error("Informe a competência e a identificação do livro.");
  if (formato === "csv") return gerarCsv(tabela, mes, situacao);
  if (formato !== "xlsx" && formato !== "pdf") throw new Error("Formato de livro inválido.");
  const relatorio: Relatorio = {
    ...tabela,
    periodo: formatarCompetencia(mes),
    filtros: situacao + " · " + tabela.filtros,
    emitidoEm: new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
    }).format(new Date()),
  };
  const logo = await readFile(join(process.cwd(), "public", "tescod.png"));
  if (formato === "xlsx") return (await import("../relatorios/excel")).gerarExcel(relatorio, logo);
  const { gerarPdf } = await import("../relatorios/pdf");
  return new Uint8Array(await gerarPdf(relatorio, logo));
}
