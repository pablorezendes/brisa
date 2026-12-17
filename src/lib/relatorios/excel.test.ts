import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { gerarExcel } from "./excel";
import { montarContas } from "./montar";
import type { Relatorio } from "./tipos";

const logo = readFileSync("public/tescod.png");

const exemplo: Relatorio = {
  titulo: "Fluxo de caixa",
  periodo: "Novembro de 2026",
  filtros: "Conta exemplo",
  emitidoEm: "17/12/2026 14h",
  resumo: [
    { rotulo: "Saldo inicial", valor: 6546044 },
    { rotulo: "Saldo final", valor: 6509602 },
  ],
  colunas: [
    { titulo: "Data", tipo: "data", largura: 65 },
    { titulo: "Documento", tipo: "texto", largura: 100 },
    { titulo: "Origem", tipo: "texto", largura: 150 },
    { titulo: "Tipo", tipo: "texto", largura: 50 },
    { titulo: "Valor", tipo: "dinheiro", largura: 80 },
    { titulo: "Saldo", tipo: "saldo", largura: 80 },
  ],
  linhas: [
    { celulas: ["2026-11-03", "001", "=2+2", "Entrada", 33060621, 39606665], contabiliza: true },
    { celulas: ["2026-11-30", "002", "Despesa", "Saída", -33097063, 6509602], contabiliza: true },
  ],
};

async function abrir(rel: Relatorio) {
  const bytes = await gerarExcel(rel, logo);
  const arquivo = new ExcelJS.Workbook();
  await arquivo.xlsx.load(bytes.buffer);
  return arquivo.worksheets[0];
}

describe("exportação Excel dos relatórios financeiros", () => {
  it("preserva moeda, sinais e datas, evita fórmulas vindas dos registros e não soma saldos", async () => {
    const aba = await abrir(exemplo);
    expect(aba.autoFilter).toBe("A7:F9");
    expect(aba.views[0]).toMatchObject({ state: "frozen", ySplit: 7 });
    expect(aba.getImages()).toHaveLength(1);
    expect(aba.workbook.getImage(0).buffer?.byteLength).toBe(logo.byteLength);
    expect(aba.headerFooter.oddFooter).toContain("tescod.com");
    expect(aba.pageSetup.printTitlesRow).toBe("7:7");
    expect(aba.pageSetup.fitToWidth).toBe(1);
    expect(aba.getCell("A5").value).toBe(65460.44);
    expect(aba.getCell("A8").value).toEqual(new Date("2026-11-03T00:00:00Z"));
    expect(aba.getCell("B8").value).toBe("001");
    expect(aba.getCell("C8").value).toBe("=2+2");
    expect(aba.getCell("E9").value).toBe(-330970.63);
    expect(aba.getCell("E9").numFmt).toContain("R$");
    expect(aba.getCell("E6").value).toEqual({ formula: "ROUND(SUBTOTAL(109,E8:E9),2)", result: -364.42 });
    expect(aba.getCell("F6").value).toBeNull();
    expect(aba.getCell("F9").value).toBe(65096.02);
  });

  it.each(["PAGAR", "RECEBER"] as const)("permite filtrar meses e mantém linhas de consulta fora dos totais em %s", async dominio => {
    const dados = { origem: "Brisa", descricao: "Serviço", vencimento: null, dataPagamento: null };
    const aba = await abrir(montarContas(dominio, [
      { ...dados, id: "1", titulo: "Exemplo 1", competencia: "2026-10", situacao: "Parcial", devido: 13011, pago: 3011, aberto: 10000, contabiliza: true },
      { ...dados, id: "2", titulo: "Exemplo 2", competencia: "2026-12", situacao: "Cancelado", devido: 90000, pago: 0, aberto: 90000, contabiliza: false },
    ], ["2026-10", "2026-12"], new URLSearchParams()));
    expect(aba.autoFilter).toBe("A7:L9");
    expect(aba.getCell("B8").numFmt).toBe("mm/yyyy");
    expect(aba.getCell("B8").value).toEqual(new Date("2026-10-01T00:00:00Z"));
    expect(aba.getCell("J7").value).toBe(dominio === "PAGAR" ? "Pago" : "Recebido");
    expect(aba.getCell("L9").value).toBe("Não");
    expect(aba.getCell("I9").value).toBe(900);
    expect(aba.getColumn("M").hidden).toBe(true);
    expect(aba.getCell("M9").formula).toBe('IF(L9="Sim",I9,0)');
    expect(aba.getCell("I6").value).toEqual({ formula: "ROUND(SUBTOTAL(109,M8:M9),2)", result: 130.11 });
    expect(aba.getCell("K6").result).toBe(100);
  });

  it("mantém o aviso de saldo indisponível e não cria referência circular quando o período está vazio", async () => {
    const aba = await abrir({ ...exemplo, resumo: [{ rotulo: "Saldo inicial", valor: null }], linhas: [] });
    expect(aba.getCell("A5").value).toBe("Indisponível");
    expect(aba.getCell("E6").value).toBe(0);
    expect(aba.getCell("A8").value).toContain("Nenhum lançamento");
  });
});
