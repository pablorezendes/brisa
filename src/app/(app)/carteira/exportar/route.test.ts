import { renderToStaticMarkup } from "react-dom/server";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoliticaAcesso } from "@/lib/acesso/politica";
import type { TituloCarteira } from "@/lib/acesso/carteira";
import { gerarPdf } from "@/lib/relatorios/pdf";
import Carteira from "../page";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ acesso: vi.fn(), carteira: vi.fn(), db: {} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: mocks.db }));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso }));
vi.mock("@/lib/consultas/rateios", () => ({ consultarResumoRateios: vi.fn() }));
vi.mock("@/lib/acesso/carteira", async original => ({
  ...await original<typeof import("@/lib/acesso/carteira")>(), consultarCarteira: mocks.carteira,
}));
vi.mock("@/lib/relatorios/pdf", async original => ({
  gerarPdf: vi.fn((await original<typeof import("@/lib/relatorios/pdf")>()).gerarPdf),
}));

const acesso: PoliticaAcesso = {
  usuarioId: "socio", perfil: "SOCIO", ativo: true, global: false,
  permissoes: ["carteira.ver", "financeiro.ver", "relatorios.exportar"],
  regras: [{ tipo: "UNIDADE", recursoId: "A", efeito: "PERMITIR" }],
};
const receber: TituloCarteira = {
  id: "id-interno", origem: "WIDESYS", natureza: "RECEBER", competencia: "2026-12",
  imovel: "Unidade A", cliente: "Cliente restrito", vencimento: "2026-12-15", devido: 10010, pago: 9012, aberto: 998,
};
const pagar: TituloCarteira = {
  ...receber, id: "outro-id-interno", imovel: "=1+1", natureza: "PAGAR", vencimento: null, devido: 5000, pago: 2001, aberto: 2999,
};

const solicitar = (parametros = "") => GET(new Request("https://brisa.test/carteira/exportar?mes=2026-12" + parametros));
const tela = async () => renderToStaticMarkup(await Carteira({
  searchParams: Promise.resolve({ aba: "financeiro", mes: "2026-12", q: "Unidade A" }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.acesso.mockResolvedValue(acesso);
  mocks.carteira.mockResolvedValue({
    clientes: [{ nome: "Dados privados", documento: "doc-privado" }], empreendimentos: [], imoveis: [], contratos: [],
    titulos: [receber, pagar],
  });
});

describe("Exportação do financeiro da carteira", () => {
  it("oferece os três formatos para o mês inteiro e preserva o link CSV", async () => {
    const html = await tela();
    expect(html).toContain('href="/carteira/exportar?mes=2026-12"');
    expect(html).toContain('href="/carteira/exportar?mes=2026-12&amp;formato=pdf"');
    expect(html).toContain('href="/carteira/exportar?mes=2026-12&amp;formato=xlsx"');
    expect(html).toContain("sem a busca");
    mocks.acesso.mockResolvedValue({ ...acesso, permissoes: ["carteira.ver", "financeiro.ver"] });
    expect(await tela()).not.toContain("/carteira/exportar");
  });

  it.each(["pdf", "xlsx", "csv"])("verifica as permissões antes de consultar %s", async formato => {
    for (const falta of acesso.permissoes) {
      mocks.acesso.mockResolvedValue({ ...acesso, permissoes: acesso.permissoes.filter(p => p !== falta) });
      expect((await solicitar("&formato=" + formato)).status).toBe(403);
    }
    expect(mocks.carteira).not.toHaveBeenCalled();
  });

  it("recusa competência ou formato ambíguos", async () => {
    for (const q of ["&mes=2026-11", "&formato=html", "&formato=pdf&formato=xlsx"]) {
      expect((await solicitar(q)).status).toBe(400);
    }
    expect(mocks.carteira).not.toHaveBeenCalled();
  });

  it("mantém o CSV anterior e aplica o mesmo escopo de acesso", async () => {
    const resposta = await solicitar();
    expect(resposta.headers.get("Content-Disposition")).toBe('attachment; filename="carteira-2026-12.csv"');
    const csv = await resposta.text();
    expect(csv).toContain("Cliente restrito");
    expect(csv).not.toMatch(/id-interno|Dados privados|doc-privado/);
    expect(await (await solicitar("&formato=csv")).text()).toBe(csv);
    expect(mocks.carteira).toHaveBeenCalledWith(mocks.db, acesso, "2026-12");
  });

  it("gera PDF somente dos títulos da carteira e separa baixas e saldos por natureza", async () => {
    const r = await solicitar("&formato=pdf&unidade=B");
    expect(r.headers.get("Content-Type")).toBe("application/pdf");
    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    expect((await PDFDocument.load(await r.arrayBuffer())).getPageCount()).toBe(1);
    expect(mocks.carteira).toHaveBeenCalledWith(mocks.db, acesso, "2026-12");
    const [rel] = vi.mocked(gerarPdf).mock.calls[0];
    expect(rel.resumo.map(x => x.valor)).toEqual([9012, 998, 2001, 2999]);
    expect(rel.linhas).toHaveLength(2);
    expect(JSON.stringify(rel)).not.toMatch(/id-interno|Dados privados|doc-privado/);
  });

  it("gera XLSX com as nove colunas, moeda, data, filtros e células de texto seguras", async () => {
    const r = await solicitar("&formato=xlsx");
    expect(r.headers.get("Content-Disposition")).toBe('attachment; filename="carteira-2026-12.xlsx"');
    expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const livro = new ExcelJS.Workbook();
    await livro.xlsx.load(await r.arrayBuffer());
    const aba = livro.worksheets[0];
    expect(aba.autoFilter).toBe("A7:I9");
    expect(aba.getCell("C9").value).toBe("=1+1");
    expect(aba.getCell("D8").value).toBe("Cliente restrito");
    expect(aba.getCell("E8").numFmt).toBe("mm/yyyy");
    expect(aba.getCell("F8").value).toEqual(new Date("2026-12-15T00:00:00Z"));
    expect(aba.getCell("F9").value).toBeNull();
    expect(aba.getCell("G8").value).toBe(100.10);
    expect(aba.getCell("H9").value).toBe(20.01);
    expect(aba.getCell("I9").value).toBe(29.99);
    expect(JSON.stringify(aba.getSheetValues())).not.toMatch(/id-interno|Dados privados|doc-privado/);
  });
});
