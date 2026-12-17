import ExcelJS from "exceljs";
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { livros } from "./livros";
import { arquivoLivro } from "./exportar";
import type { Conta, Partida } from "./tipos";

const contas: Conta[] = [
  { codigo: "01", nome: "Banco", grupo: "ATIVO", ativa: true },
  { codigo: "04", nome: "Tarifas", grupo: "DESPESA", ativa: true },
];
const partida: Partida = {
  chave: "item", data: "2026-11-17", historico: "Manutenção", referencia: "A-23", origem: "Brisa",
  centro: "Administração", debito: "04", credito: "01", valor: 12345,
};
const mes = "2026-11", contexto = "Empresa exemplo · CNPJ 00.000.000/0000-00 · Em conferência";

describe("arquivos dos livros contábeis", () => {
  it("CSV separa códigos de contas, identifica o livro, protege texto e conserva o valor com sinal", async () => {
    const itens = livros([{
      ...partida, referencia: 'A;"B"', historico: "\n =1+1", centro: "\uFEFF＠teste", origem: " \t+3",
    }], contas, mes);
    const bytes = await arquivoLivro(itens.diario, mes, contexto, "csv");
    expect([...bytes.subarray(0, 3)]).toEqual([239, 187, 191]);
    const [cabecalho, registro, fim] = new TextDecoder().decode(bytes).split("\r\n");
    expect(cabecalho).toContain('"Débito";"Conta debitada"');
    expect(registro).toBe('"' + contexto +
      '";"11/2026";"17/11/2026";"\'+3";"A;""B""";"\'=1+1";"\'＠teste";"04";"Tarifas";"01";"Banco";123,45');
    expect(fim).toBe("");
    const csv = await arquivoLivro(itens.dre, mes, contexto, "csv");
    expect(new TextDecoder().decode(csv)).toContain(";-123,45\r\n");
  });

  it("o arquivo de competência sem partidas não inventa valores", async () => {
    const tabela = livros([], contas, mes).diario;
    const csv = new TextDecoder().decode(await arquivoLivro(tabela, mes, contexto, "csv"));
    expect(csv.split("\r\n")).toHaveLength(2);
    expect(csv).toContain(contexto);
    await expect(arquivoLivro(tabela, mes, "", "csv")).rejects.toThrow("identificação");
  });

  it("Excel exibe empresa, crédito e débito filtráveis e não soma saldos do razão", async () => {
    const tabela = livros([{ ...partida, historico: "=3+2" }], contas, mes).razao;
    const arquivo = new ExcelJS.Workbook();
    await arquivo.xlsx.load((await arquivoLivro(tabela, mes, contexto, "xlsx")).buffer);
    const aba = arquivo.worksheets[0];
    expect(aba.getCell("A2").value).toContain(contexto);
    expect(aba.getImages()).toHaveLength(1);
    expect(aba.autoFilter).toEqual("A7:J11");
    expect(aba.getCell("G6").result).toEqual(123.45);
    expect(aba.getCell("H6").result).toEqual(123.45);
    expect(aba.getCell("I6").value).toBeNull();
    expect(aba.getCell("D9").value).toBe("=3+2");
    expect(aba.getCell("J9").value).toBe("C");
  });

  it("o PDF repete CNPJ, situação e marca do fornecedor inclusive nas páginas seguintes", async () => {
    const muitas = Array.from({ length: 47 }, (_, n) => ({ ...partida, chave: String(n) }));
    const doc = await PDFDocument.load(await arquivoLivro(livros(muitas, contas, mes).diario, mes, contexto, "pdf"));
    expect(doc.getPageCount()).toBeGreaterThan(1);
    for (const p of doc.getPages()) {
      const conteudo = p.node.Contents();
      const partes = conteudo instanceof PDFArray ? conteudo.asArray().map(r => doc.context.lookup(r)) : [conteudo];
      const stream = partes.map(raw => {
        if (!(raw instanceof PDFRawStream)) throw new Error("Página sem conteúdo.");
        return Buffer.from(decodePDFRawStream(raw).decode()).toString("latin1");
      }).join("\n");
      const textos = Array.from(stream.matchAll(/<([a-fA-F0-9]+)>\s*Tj/g), m => Buffer.from(m[1], "hex").toString("latin1"));
      expect(textos.join(" ")).toContain(contexto);
      expect(textos).toContain("FORNECEDOR");
      expect(stream).toContain(" Do");
    }
  });
});
