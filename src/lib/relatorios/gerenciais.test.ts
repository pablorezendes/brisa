import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoliticaAcesso } from "../acesso/politica";
import type { LinhaUnificada } from "../unificacao/tipos";
import { apurarFluxo, type MovimentoFluxo } from "./fluxo";
import { catalogoGerenciais } from "./gerenciais-catalogo";
import { relatorioGerencial } from "./gerenciais";
import { gerarExcel } from "./excel";
import { gerarPdf } from "./pdf";

const mocks = vi.hoisted(() => ({
  acesso: vi.fn(), operacao: vi.fn(), classificacoes: vi.fn(), referencias: vi.fn(), rateios: vi.fn(), fluxo: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEGADO"); } }));
vi.mock("../acesso/servidor", () => ({ acessoAtual: mocks.acesso }));
vi.mock("../autorizacao", () => ({ perfilPodeVerComissoes: (perfil: string) => perfil === "ADMINISTRADOR" }));
vi.mock("../consultas/operacao-na-requisicao", () => ({ operacaoNaRequisicao: mocks.operacao }));
vi.mock("../consultas/rateios", () => ({ consultarResumoRateios: mocks.rateios }));
vi.mock("./consulta-fluxo", () => ({ consultarFluxo: mocks.fluxo }));
vi.mock("../db", () => ({ prisma: {
  despesaDocumento: { findMany: mocks.classificacoes },
  tituloFinanceiroLegado: { findMany: mocks.referencias },
} }));

const financeiro: PoliticaAcesso = {
  usuarioId: "exemplo", perfil: "FINANCEIRO", ativo: true, global: true, regras: [],
  permissoes: ["cadastros.sensiveis", "financeiro.ver", "caixa.ver", "despesas.ver", "relatorios.ver"],
};
const janela = { de: "2026-10-20", ate: "2026-11-15", conta: "todas" };
const gerar = (id: string) => relatorioGerencial(id, janela);

function titulo(id: string, extra: Partial<LinhaUnificada> = {}): LinhaUnificada {
  const chave = "WIDESYS:" + (extra.dominio ?? "RECEBER") + ":" + id;
  return {
    chave, dominio: "RECEBER", origem: "WIDESYS", origemId: id, titulo: id, descricao: "Aluguel",
    href: null, hash: "hash-interno", qualidade: "OK", motivos: [], campos: {}, nomeNorm: id, estado: "ATIVO",
    origens: ["WIDESYS"], fontes: [chave], versao: 1, candidatos: [], avisos: [], contabiliza: true, divergencias: [],
    competencia: "2026-10", vencimento: "2026-10-31", data: "2026-11-03", valor: 1001, pago: 301, aberto: 700, ...extra,
  };
}

function operacao(...linhas: LinhaUnificada[]) {
  mocks.operacao.mockResolvedValue({ fontes: linhas, linhas, decisoes: [] });
}
function movimentos(base: number | null, ...dados: [string, number, string][]) {
  const itens: MovimentoFluxo[] = dados.map(([data, valor, conta], i) => ({
    id: String(i), data, valor, conta, hora: "", plano: "- - Manuten&ccedil;&atilde;o", forma: "Pix", documento: null, pessoa: null,
  }));
  const f = apurarFluxo(itens, { id: "todas", nome: "Todas", base }, janela);
  mocks.fluxo.mockResolvedValue({ ...f, janela, conta: "Todas", aviso: "",
    linhas: f.linhas.map(m => ({ ...m, contaChave: m.conta, conta: "Conta com apelido comum" })) });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-16T00:30:00Z")); // Ainda é dia 15 em Goiânia.
  mocks.acesso.mockResolvedValue(financeiro);
  mocks.classificacoes.mockResolvedValue([]);
  mocks.referencias.mockResolvedValue([]);
  mocks.rateios.mockResolvedValue({ custos: [] });
  movimentos(null);
  operacao();
});
afterEach(() => { vi.useRealTimers(); });

describe("Relatórios gerenciais", () => {
  const logo = readFileSync("public/tescod.png");
  it.each(catalogoGerenciais)("abre PDF e Excel com filtros e valores de $id", async modelo => {
    operacao(titulo("cliente"), titulo("fornecedor", { dominio: "PAGAR" }),
      titulo("sem data", { vencimento: null }), titulo("quitado", { pago: 1001, aberto: 0 }));
    movimentos(50, ["2026-10-21", 1001, "exemplo"], ["2026-10-22", -200, "exemplo"]);
    mocks.rateios.mockResolvedValue({ custos: [
      { empreendimento: "Prédio", empreendimentoId: "p", competencia: "2026-10", valor: 400, parcelas: 1 },
    ] });
    const rel = await gerar(modelo.id);
    expect(rel.linhas.length).toBeGreaterThan(0);
    for (const linha of rel.linhas) expect(linha.celulas).toHaveLength(rel.colunas.length);
    const pdf = await PDFDocument.load(await gerarPdf(rel, logo));
    expect(pdf.getPageCount()).toBeGreaterThan(0);
    const arquivo = new ExcelJS.Workbook();
    await arquivo.xlsx.load((await gerarExcel(rel, logo)).buffer);
    const aba = arquivo.worksheets[0];
    expect(aba.autoFilter).toBeTruthy();
    rel.colunas.forEach((coluna, indice) => {
      const v = rel.linhas[0].celulas[indice];
      if (typeof v === "number") expect(aba.getCell(8, indice + 1).value)
        .toBe(coluna.tipo === "numero" ? v : v / 100);
      if (coluna.tipo === "saldo") expect(aba.getCell(6, indice + 1).formula).toBeFalsy();
    });
  });

  it("tem IDs únicos e mantém cabeçalhos quando não há dados", async () => {
    expect(new Set(catalogoGerenciais.map(m => m.id)).size).toBe(catalogoGerenciais.length);
    for (const modelo of catalogoGerenciais) {
      const r = await gerar(modelo.id);
      expect(r.titulo).toBe(modelo.titulo);
      expect(r.linhas).toEqual([]);
      expect(r.colunas.length).toBeGreaterThanOrEqual(4);
      expect(r.resumo.length).toBeGreaterThanOrEqual(3);
      expect(r.resumo.length).toBeLessThanOrEqual(5);
    }
  });

  it("nega modelos desconhecidos, perfis sem acesso global, escopo ou permissão antes de buscar dados", async () => {
    await expect(gerar("inexistente")).rejects.toThrow("NEGADO");
    await expect(relatorioGerencial("agenda-vencimentos", { ...janela, de: "2026-02-30" })).rejects.toThrow("NEGADO");
    for (const falta of ["cadastros.sensiveis", "financeiro.ver", "relatorios.ver", "despesas.ver"]) {
      mocks.acesso.mockResolvedValue({ ...financeiro, permissoes: financeiro.permissoes.filter(p => p !== falta) });
      await expect(gerar("custos-rateados")).rejects.toThrow("NEGADO");
    }
    for (const mudanca of [{ global: false }, { ativo: false }, { regras: [{ efeito: "BLOQUEAR" }] }, { perfil: "OPERADOR" }]) {
      mocks.acesso.mockResolvedValue({ ...financeiro, ...mudanca });
      await expect(gerar("receber-clientes")).rejects.toThrow("NEGADO");
      await expect(gerar("caixa-contas")).rejects.toThrow("NEGADO");
    }
    expect(mocks.operacao).not.toHaveBeenCalled();
    expect(mocks.fluxo).not.toHaveBeenCalled();
    expect(mocks.rateios).not.toHaveBeenCalled();
  });

  it("não mistura baixas, movimentos, duplicatas, cancelamentos, ausências ou vínculos restritos nos títulos", async () => {
    const t = titulo("único", { baixaLocalWidesys: true });
    const restrito = titulo("oculto", { restrito: true });
    operacao(t, t, titulo("outra", { dominio: "PAGAR", valor: 400, pago: 400, aberto: 0 }),
      titulo("cancelado", { cancelado: true }), titulo("não contabiliza", { contabiliza: false }),
      titulo("extrato", { dominio: "MOVIMENTO" }), titulo("baixa", { dominio: "BAIXA_RECEBER" }),
      titulo("ausente", { estado: "AUSENTE" }), restrito, titulo("cópia", { fontes: [restrito.chave] }),
      titulo("mês anterior", { competencia: "2026-09" }));
    const r = await gerar("titulos-competencia");
    expect(r.periodo).toBe("OUT/2026 a NOV/2026");
    expect(r.linhas.map(l => l.celulas)).toEqual([["2026-10", 1001, 301, 700, 400, 400, 0, 601]]);
    expect(mocks.operacao).toHaveBeenCalledTimes(1);
    expect(mocks.fluxo).not.toHaveBeenCalled();
  });

  it("faz a projeção pelo saldo remanescente e mantém os lados do caixa separados", async () => {
    operacao(titulo("r"), titulo("p", { dominio: "PAGAR", vencimento: janela.ate, valor: 700, pago: 300, aberto: 400 }),
      titulo("aberto", { vencimento: null }), titulo("quitado", { pago: 1001, aberto: 0 }),
      titulo("fora", { vencimento: "2026-10-19" }));
    expect((await gerar("previsao-caixa")).linhas.map(l => l.celulas)).toEqual([
      ["2026-10-31", "Vencido", 1, 700, 0, 700, 700], ["2026-11-15", "Hoje", 1, 0, 400, -400, 300],
    ]);
    expect((await gerar("agenda-vencimentos")).resumo.map(x => x.valor)).toEqual([2, 700, 400]);
    expect((await gerar("titulos-quitados")).resumo.map(x => x.valor)).toEqual([1, 1001, 0]);
    expect((await gerar("titulos-parciais")).resumo.map(x => x.valor)).toEqual([2, 301, 300, 700, 400]);
    expect((await gerar("sem-vencimento")).resumo.map(x => x.valor)).toEqual([1, 700, 0]);
  });

  it("mede dias corridos em São Paulo, sem incluir vencimentos de hoje, quitados ou títulos a pagar", async () => {
    operacao(titulo("15 dias"), titulo("16 dias", { vencimento: "2026-10-30" }),
      titulo("hoje", { vencimento: "2026-11-15" }), titulo("pagar", { dominio: "PAGAR" }),
      titulo("antigo", { vencimento: "2026-04-01" }), titulo("quitado", { pago: 1001, aberto: 0 }));
    const r = await gerar("atraso-faixas");
    expect(r.linhas.map(l => l.celulas[0])).toEqual(["8 a 15 dias", "16 a 30 dias", "Mais de 90 dias"]);
    expect(r.resumo.map(x => x.valor)).toEqual([3, 2100, 700]);
    expect((await gerar("inadimplencia")).linhas.map(l => l.celulas[1])).toEqual(["antigo", "16 dias", "15 dias"]);
    expect((await gerar("pagamentos-vencidos")).linhas.map(l => l.celulas[1])).toEqual(["pagar"]);
  });

  it("mantém homônimos separados e usa a classificação local permitida", async () => {
    const parte = { titulo: "Fornecedor", dominio: "PAGAR", pessoaChave: "cadastro1" } as const;
    const t = titulo("a", parte);
    operacao(t, titulo("b", parte), titulo("c", { ...parte, pessoaChave: "cadastro2" }));
    mocks.classificacoes.mockResolvedValue([{ origemChave: t.chave, categoriaCodigo: "X", categoriaRotulo: "Luz",
      destinoCusto: "EMPREENDIMENTOS", restrita: false }]);
    expect((await gerar("pagar-fornecedores")).linhas.map(l => l.celulas.slice(0, 3)))
      .toEqual([["Fornecedor", 2, 2002], ["Fornecedor", 1, 1001]]);
    expect((await gerar("despesas-categorias")).linhas.map(l => l.celulas.slice(0, 3)))
      .toEqual([["Sem classificação", 2, 2002], ["Luz", 1, 1001]]);
  });

  it("preserva saldos vindos do extrato e não junta contas diferentes com o mesmo nome", async () => {
    movimentos(100, ["2026-10-01", 10, "a"], ["2026-10-20", 700, "a"], ["2026-10-20", -101, "b"], ["2026-11-13", -200, "a"]);
    expect((await gerar("resultado-mensal")).linhas.map(l => l.celulas)).toEqual([
      ["2026-10", 2, 110, 700, -101, 599, 709], ["2026-11", 1, 709, 0, -200, -200, 509],
    ]);
    expect((await gerar("caixa-contas")).linhas).toHaveLength(2);
    expect((await gerar("caixa-plano")).linhas[0].celulas).toEqual(["Manutenção", 3, 700, -301, 399]);
    expect((await gerar("caixa-formas")).linhas[0].celulas).toEqual(["Pix", 3, 700, -301, 399]);
    movimentos(null, ["2026-10-20", 1, "a"]);
    expect((await gerar("caixa-diario")).linhas[0].celulas).toEqual(["2026-10-20", 1, null, 1, 0, 1, null]);
    expect(mocks.operacao).not.toHaveBeenCalled();
  });

  it("rateia exclusivamente parcelas conferidas dos meses escolhidos, sem somar o título ou gerar saída", async () => {
    const base = { empreendimento: "A", empreendimentoId: "1", competencia: "2026-10", valor: 300, parcelas: 2 };
    mocks.rateios.mockResolvedValue({ custos: [base, { ...base, empreendimento: "B", empreendimentoId: "2", valor: 100 },
      { ...base, competencia: "2026-09" }, { ...base, competencia: "2026-11", valor: 250 }] });
    const r = await gerar("custos-rateados");
    expect(r.resumo.map(x => x.valor)).toEqual([2, 6, 650]);
    expect(r.linhas.map(l => l.celulas.at(-1))).toEqual([75, 25, 100]);
    expect(mocks.fluxo).not.toHaveBeenCalled();
    expect(mocks.operacao).not.toHaveBeenCalled();
  });
});
