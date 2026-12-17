import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatarDataCurta } from "../dominio/periodo";
import type { Relatorio } from "./tipos";

const tinta = rgb(.07,.18,.21), suave = rgb(.28,.38,.42), verde = rgb(.06,.40,.34);
const vermelho = rgb(.62,.19,.13), branco = rgb(1,1,1), borda = rgb(.84,.89,.89);
const [altura, largura] = PageSizes.A4;
const margem = 25, area = largura - 2*margem;
const numero = new Intl.NumberFormat("pt-BR", { minimumFractionDigits:2, maximumFractionDigits:2 });
const dinheiro = (n: number|null) => n === null ? "—" : numero.format(n / 100);
const formatar = (n:number, tipo?:string, resumo=false) => tipo==="numero" || tipo==="texto"
  ? n.toLocaleString("pt-BR") : tipo==="percentual" ? numero.format(n)+"%" : (resumo?"R$ ":"")+dinheiro(n);

function quebrar(texto: string, fonte: PDFFont, tamanho: number, max: number) {
  const linhas: string[] = [];
  let linha = "";
  for (const palavra of texto.split(/\s+/)) {
    const junto = (linha + " " + palavra).trim();
    if (fonte.widthOfTextAtSize(junto, tamanho) <= max) { linha = junto; continue; }
    if (linha) linhas.push(linha);
    linha = "";
    for (const letra of palavra) {
      if (fonte.widthOfTextAtSize(linha + letra, tamanho) > max) {
        linhas.push(linha);
        linha = "";
      }
      linha += letra;
    }
  }
  if (linha) linhas.push(linha);
  return linhas.length ? linhas : ["—"];
}

export async function gerarPdf(rel: Relatorio, logo: Uint8Array) {
  const doc = await PDFDocument.create();
  doc.setTitle("Brisa Azul | " + rel.titulo);
  doc.setAuthor("Brisa Azul");
  doc.setProducer("Tescod");
  const [normal, negrito, marca] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold), doc.embedPng(logo),
  ]);
  const caracteres = new Set(normal.getCharacterSet());
  const limpar = (s: string) => Array.from(s.normalize("NFC").replace(/\s+/g," ").trim(),
    c => caracteres.has(c.codePointAt(0)!) ? c : "?").join("");
  const total = rel.colunas.reduce((s,c) => s+c.largura,0);
  let x = margem;
  const colunas = rel.colunas.map(c => {
    const w = area*c.largura/total;
    const coluna = { ...c, w, x, numero: c.tipo !== "texto" && c.tipo !== "data" };
    x += w;
    return coluna;
  });
  let pg: PDFPage, y = 0;
  function texto(s: string, x: number, topo: number, tamanho: number, fonte = normal, color = tinta, direita = false, max = area) {
    const w = fonte.widthOfTextAtSize(s, tamanho);
    const size = w > max ? tamanho * max / w : tamanho;
    pg.drawText(s, { x: direita ? x-Math.min(max,w) : x, y:altura-topo, size, font:fonte, color });
  }
  function fundo(x: number, top: number, width: number, height: number, color: ReturnType<typeof rgb>) {
    pg.drawRectangle({x, y:altura-top-height, width, height, color});
  }
  function resumo() {
    const larguraBloco = area / rel.resumo.length;
    rel.resumo.forEach((r,i) => {
      const inicio = margem+i*larguraBloco;
      const ultimo = i === rel.resumo.length-1;
      fundo(inicio,y,larguraBloco-1,41,ultimo ? verde : rgb(.93,.96,.95));
      texto(limpar(r.rotulo.toUpperCase()),inicio+10,y+13,7.4,negrito,ultimo ? branco : suave,false,larguraBloco-18);
      texto(r.valor == null ? "—" : formatar(r.valor,r.tipo,true),inicio+10,y+31,12.3,negrito,
        ultimo ? branco : r.valor !== null && r.valor < 0 ? vermelho : tinta,false,larguraBloco-18);
    });
    y += 49;
  }
  function cabecalho() {
    pg = doc.addPage([largura, altura]);
    fundo(0,0,largura,4,verde);
    texto("BRISA AZUL    /    "+limpar(rel.secao??"Financeiro").toUpperCase(),margem,24,8.2,negrito,verde);
    texto(limpar(rel.titulo),margem,46,19,negrito,tinta,false,area-178);
    texto("FORNECEDOR",largura-margem-106,34,7,negrito,suave,true);
    pg.drawImage(marca,{x:largura-margem-98, y:altura-43, width:98, height:98*marca.height/marca.width});
    y = 62;
    for (const linha of quebrar(limpar(rel.periodo),negrito,9.4,area-142)) {
      texto(linha,margem,y,9.4,negrito,verde);
      y += 12;
    }
    texto(rel.linhas.length.toLocaleString("pt-BR") + " registros" + (colunas.some(c=>c.tipo==="dinheiro"||c.tipo==="saldo")?"  ·  Valores em R$":""),largura-margem,62,8.2,normal,suave,true);
    for (const linha of quebrar(limpar(rel.filtros),normal,8.4,area)) {
      texto(linha,margem,y,8.4,normal,suave);
      y += 11;
    }
    y += 2;
    if (doc.getPageCount() === 1) resumo();
    fundo(margem,y,area,20,tinta);
    for (const c of colunas) texto(c.titulo,c.numero ? c.x+c.w-5 : c.x+5,y+13.4,8.1,negrito,branco,c.numero,c.w-10);
    y += 20;
  }
  cabecalho();
  const limite = altura - 44;
  for (const [i,linha] of rel.linhas.entries()) {
    const celulas = colunas.map((c,j) => {
      const v = linha.celulas[j];
      if (typeof v === "number") return [formatar(v,c.tipo)];
      if (!v) return ["—"];
      if (c.tipo === "data") return [v.length === 7 ? v.slice(5) + "/" + v.slice(0,4) : formatarDataCurta(v)];
      return quebrar(limpar(v),normal,8.2,c.w-10);
    });
    const n = Math.max(...celulas.map(c => c.length));
    // Se uma descrição excepcional exceder uma página, não repetir valores na continuação.
    for (let inicio = 0; inicio < n;) {
      if (y+Math.min(8+n*10,310) > limite || (i === rel.linhas.length-1 && y+8+n*10+61 > limite && n < 30)) cabecalho();
      const qtd = Math.min(n-inicio, Math.floor((limite-y-8)/10));
      const h = qtd*10+8;
      if (i%2 === 1) fundo(margem,y,area,h,rgb(.965,.976,.977));
      for (const [j,c] of colunas.entries()) {
        const v = linha.celulas[j];
        const cor = !linha.contabiliza ? suave : typeof v === "number" && v < 0 ? vermelho : c.tipo === "saldo" ? verde : tinta;
        celulas[j].slice(inicio,inicio+qtd).forEach((s,k) => {
          texto(s,c.numero ? c.x+c.w-5 : c.x+5,y+11+k*10,8.2,c.tipo === "saldo" ? negrito : normal,cor,c.numero,c.w-10);
        });
      }
      y += h;
      fundo(margem,y-.35,area,.35,borda);
      inicio += qtd;
    }
  }
  if (!rel.linhas.length) texto("Nenhum lançamento para os filtros selecionados.",margem+6,y+24,10,normal,suave);
  if (doc.getPageCount() > 1 && y + 60 <= limite) {
    texto("TOTAIS DO PERÍODO",margem,y+15,7.5,negrito,verde);
    y += 20;
    resumo();
  }
  const paginas = doc.getPages();
  for (const [i,pagina] of paginas.entries()) {
    pg = pagina;
    fundo(margem,altura-34,area,.6,borda);
    texto("Brisa Azul   /   " + limpar(rel.titulo) + "    ·    Uso interno",margem,altura-18,8.1,negrito,suave,false,area/2-115);
    texto("Emitido em " + rel.emitidoEm + " (Brasília)    ·    tescod.com",largura/2-96,altura-18,8.1,normal,suave);
    texto("Página " + (i+1) + " de " + paginas.length,largura-margem,altura-18,8.1,negrito,verde,true);
  }
  return doc.save();
}
