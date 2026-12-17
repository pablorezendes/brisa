import ExcelJS from "exceljs";
import type { Relatorio } from "./tipos";

const PETROLEO = "FF102E32";
const FUNDO_MARCA = "FF092137";
const VERDE = "FF106958";
const CLARO = "FFE7F4EF";
const BRANCO = "FFFFFFFF";
const MOEDA = '"R$" #,##0.00;[Red]-"R$" #,##0.00;"R$" 0.00';
const CABECALHO = 7;

const fundo = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const fonte = (argb: string, bold = false, size = 10) => ({ name: "Calibri", color: { argb }, bold, size });

function faixa(aba: ExcelJS.Worksheet, linha: number, de: number, ate: number, valor: ExcelJS.CellValue) {
  if (ate > de) aba.mergeCells(linha, de, linha, ate);
  const celula = aba.getCell(linha, de);
  celula.value = valor;
  celula.alignment = { vertical: "middle", horizontal: "left", indent: 1, wrapText: true };
  return celula;
}

function topo(aba: ExcelJS.Worksheet, rel: Relatorio, logo: Uint8Array, largura: number) {
  // O Excel não recalcula a altura de faixas mescladas ao abrir o arquivo.
  const espaco = (de: number, ate: number) => Array.from({ length: ate - de + 1 },
    (_,i) => aba.getColumn(de + i).width ?? 14).reduce((a,b) => a+b, 0);
  const caracteres = Math.max(30, Math.floor(espaco(1,largura)*.8)-4);
  const titulo = faixa(aba, 1, 1, largura - 2, `Brisa Azul   /   ${rel.titulo}`);
  titulo.font = fonte(BRANCO, true, 16);
  titulo.fill = fundo(FUNDO_MARCA);
  faixa(aba, 1, largura - 1, largura, null).fill = fundo(FUNDO_MARCA);
  aba.getRow(1).height = Math.max(44, 8 + 23 * Math.ceil((rel.titulo.length + 16) / Math.max(20,espaco(1,largura-2)*.51)));
  const marca = aba.workbook.addImage({ base64: Buffer.from(logo).toString("base64"), extension: "png" });
  aba.addImage(marca, {
    // Duas âncoras mantêm editAs no elemento correto ao abrir em outros leitores.
    tl: { col: largura - 2 + 0.4, row: 0.3 } as ExcelJS.Anchor,
    br: { col: largura - 1, row: 0.93 } as ExcelJS.Anchor, editAs: "oneCell",
    hyperlinks: { hyperlink: "https://tescod.com/", tooltip: "Fornecedor Tescod" },
  });
  const contexto = [rel.periodo, rel.filtros].filter(Boolean).join("   •   ");
  const filtros = faixa(aba, 2, 1, largura, contexto);
  filtros.font = fonte(PETROLEO, true, 11);
  aba.getRow(2).height = Math.min(409, 23 + 15 * Math.floor(contexto.length / caracteres));
  const original = faixa(aba, 3, 1, largura,
    `Resumo antes dos filtros do Excel   •   ${rel.linhas.length} registros   •   Emitido em ${rel.emitidoEm}   •   Fornecedor Tescod   |   tescod.com`);
  original.font = fonte("FF47646A");
  aba.getRow(3).height = 21 + 15*Math.floor(original.text.length/caracteres);
  aba.getRow(4).height = 21;
  rel.resumo.forEach(({ rotulo, valor, tipo }, i) => {
    const de = Math.floor(i * largura / rel.resumo.length) + 1;
    const ate = Math.floor((i + 1) * largura / rel.resumo.length);
    const nome = faixa(aba, 4, de, ate, rotulo);
    aba.getRow(4).height = Math.max(aba.getRow(4).height, 21 + 15 * Math.floor(rotulo.length / Math.max(8,espaco(de,ate)*.77-4)));
    nome.font = fonte(VERDE, true);
    nome.fill = fundo(CLARO);
    const total = faixa(aba, 5, de, ate, valor === null ? "Indisponível" : tipo==="numero"?valor:valor / 100);
    total.numFmt = tipo==="numero"?"#,##0":tipo==="percentual"?"0.00%":MOEDA;
    total.font = fonte(PETROLEO, true, 13);
    total.alignment = { vertical:"middle", horizontal:"left", shrinkToFit:true, indent:1 };
    total.fill = fundo(CLARO);
  });
  aba.getRow(5).height = 28;
}

// A competência tem valor de data, permitindo ordenar meses inclusive entre anos.
function preencher(celula: ExcelJS.Cell, tipo: Relatorio["colunas"][number]["tipo"], valor: string | number | null) {
  if (tipo === "dinheiro" || tipo === "saldo" || tipo==="percentual" || tipo==="numero") {
    celula.value = typeof valor === "number" ? (tipo==="numero"?valor:valor / 100) : null;
    celula.numFmt = tipo==="numero"?"#,##0":tipo==="percentual"?"0.00%":MOEDA;
    celula.alignment = { vertical: "middle", horizontal: "right", indent: 1 };
  } else if (tipo === "data" && typeof valor === "string") {
    const mes = valor.length === 7;
    const iso = mes ? `${valor}-01` : valor;
    const data = new Date(`${iso}T00:00:00Z`);
    celula.value = Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === iso ? data : valor;
    celula.numFmt = mes ? "mm/yyyy" : "dd/mm/yyyy";
    celula.alignment = { vertical: "middle", horizontal: "center" };
  } else {
    // Texto vindo de cadastros não deve virar fórmula, mesmo com prefixo "=".
    celula.value = valor;
    celula.alignment = { vertical: "middle", wrapText: true, indent: 1, horizontal: "left" };
  }
}

export async function gerarExcel(rel: Relatorio, logo: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const arquivo = new ExcelJS.Workbook();
  arquivo.creator = "Brisa Azul";
  arquivo.title = rel.titulo;
  arquivo.calcProperties.fullCalcOnLoad = true;
  const aba = arquivo.addWorksheet("Lançamentos", {
    views: [{ state: "frozen", xSplit: 1, ySplit: CABECALHO, showGridLines: false }],
    pageSetup: {
      orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      printTitlesRow: `${CABECALHO}:${CABECALHO}`,
      margins: { top: 0.55, bottom: 0.55, left: 0.3, right: 0.3, header: 0.22, footer: 0.22 },
    },
    headerFooter: {
      oddHeader: `&LBrisa Azul&R${rel.titulo.replaceAll("&", "&&")}`,
      oddFooter: "&LFornecedor Tescod  |  tescod.com&CPágina &P de &N&R&A",
    },
  });
  const mostrarInclusao = rel.linhas.some(l => !l.contabiliza);
  const colunas = [...rel.colunas];
  if (mostrarInclusao) colunas.push({ titulo: "Nos totais", tipo: "texto", largura: 65 });
  const n = colunas.length;
  const largura = Math.max(n, rel.resumo.length, 4);
  const fim = CABECALHO + rel.linhas.length;
  const letra = (i: number) => aba.getColumn(i).letter;
  aba.pageSetup.printArea = `A1:${letra(largura)}${Math.max(fim, CABECALHO + 1)}`;
  aba.autoFilter = `A${CABECALHO}:${letra(n)}${fim}`;
  const larguras = colunas.map(c => Math.max(c.titulo.length + 5,
    c.tipo === "texto" ? Math.max(14, Math.min(42, Math.round(c.largura / 4))) : c.tipo === "data" ? 16 : 22));
  aba.columns = larguras.map(width => ({ width }));
  topo(aba, rel, logo, largura);
  aba.getRow(CABECALHO).height = 26;
  aba.getRow(6).height = 25;
  const primeiroValor = colunas.findIndex(c => c.tipo === "dinheiro" && c.subtotal !== false);
  const avisoSaldo = colunas.some(c => c.tipo === "saldo") ? "   •   O saldo segue a ordem original dos lançamentos." : "";
  if (primeiroValor !== 0) {
    const parcial = faixa(aba, 6, 1, primeiroValor<0?largura:primeiroValor, primeiroValor<0?
      "Use os filtros na linha abaixo para consultar os registros." : `Subtotal das linhas visíveis${avisoSaldo}`);
    parcial.font = fonte(VERDE, true, 11);
  }
  let auxiliar = largura;
  colunas.forEach((coluna, indice) => {
    const j = indice + 1;
    const titulo = aba.getCell(CABECALHO, j);
    titulo.value = coluna.titulo;
    titulo.fill = fundo(VERDE);
    titulo.font = fonte(BRANCO, true);
    titulo.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
    if (coluna.tipo !== "dinheiro" || coluna.subtotal === false) return;
    // Campos fora dos totais continuam visíveis, numéricos e filtráveis. As colunas
    // auxiliares só existem quando o arquivo contém linhas nessa situação.
    const base = mostrarInclusao ? ++auxiliar : j;
    if (mostrarInclusao) aba.getColumn(base).hidden = true;
    let soma = 0;
    rel.linhas.forEach(({ celulas, contabiliza }, i) => {
      const valor = celulas[indice];
      const incluir = contabiliza && typeof valor === "number" ? valor : 0;
      soma += incluir;
      if (mostrarInclusao) {
        const r = CABECALHO + 1 + i;
        aba.getCell(r, base).value = { formula: `IF(${letra(n)}${r}="Sim",${letra(j)}${r},0)`, result: incluir / 100 };
      }
    });
    const total = aba.getCell(6, j);
    total.font = fonte(VERDE, true, 11);
    total.alignment = { vertical: "middle", horizontal: "right", indent: 1 };
    total.numFmt = MOEDA;
    total.value = rel.linhas.length
      ? { formula: `ROUND(SUBTOTAL(109,${letra(base)}${CABECALHO + 1}:${letra(base)}${fim}),2)`, result: soma / 100 }
      : 0;
  });
  rel.linhas.forEach(({ celulas, contabiliza }, i) => {
    const linha = aba.getRow(CABECALHO + i + 1);
    const cor = contabiliza ? (i % 2 ? "FFF2F7F6" : BRANCO) : "FFFFF3DA";
    let altura = 23;
    colunas.forEach(({ tipo }, k) => {
      const valor = k < rel.colunas.length ? celulas[k] : (contabiliza ? "Sim" : "Não");
      const celula = linha.getCell(k + 1);
      preencher(celula, tipo, valor);
      celula.fill = fundo(cor);
      celula.font = fonte(PETROLEO, tipo === "saldo");
      if (tipo === "texto" && typeof valor === "string") {
        const linhas = valor.split(/\r?\n/).reduce((s, parte) => s + Math.max(1, Math.ceil(parte.length / (larguras[k] * 0.8 - 2))), 0);
        altura = Math.max(altura, 7 + 15 * linhas);
      }
    });
    linha.height = Math.min(409, altura);
  });
  if (!rel.linhas.length) {
    faixa(aba, CABECALHO + 1, 1, largura, "Nenhum lançamento para os filtros escolhidos.").font = fonte(PETROLEO);
    aba.getRow(CABECALHO + 1).height = 30;
  }
  return new Uint8Array(await arquivo.xlsx.writeBuffer());
}
