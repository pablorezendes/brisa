import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LinhaUnificada } from "../unificacao/tipos";

const mocks = vi.hoisted(() => ({ exigir: vi.fn(), perfil: vi.fn(), ler: vi.fn(), lotes: vi.fn(), captura: vi.fn(), analise: vi.fn(), excluidos: vi.fn(), excel: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("../acesso/servidor", () => ({ exigirPermissaoAcesso: mocks.exigir }));
vi.mock("../autorizacao", () => ({ perfilAtual: mocks.perfil, perfilPodeVerComissoes: (p: string) => p === "ADMINISTRADOR" }));
vi.mock("./operacao-na-requisicao", () => ({ operacaoNaRequisicao: mocks.ler }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEGADO"); } }));
vi.mock("../db", () => ({ prisma: {
  importacaoPlanilhaLinha: { groupBy: mocks.lotes }, importacaoLegadoLote: { findFirst: mocks.captura },
  unificacaoDecisao: { findFirst: mocks.analise }, recursoGovernado: { count: mocks.excluidos },
  importacaoPlanilhaLote: { findFirst: mocks.excel },
} }));
import { listarTitulosFinanceiros, listarUnificados, organizacaoDosDados } from "./unificacao";

const linha = (chave: string, origem: "BRISA" | "WIDESYS", origens: string[], estado = "ATIVO") => ({
  chave, origem, origens, estado, contabiliza: estado === "ATIVO", dominio: "MOVIMENTO", titulo: chave,
  descricao: "teste", campos: {}, natureza: "ENTRADA", valor: 100, data: "2026-09-10",
} as LinhaUnificada);

describe("consulta de origens e situação real da consolidação", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.exigir.mockResolvedValue({}); mocks.perfil.mockResolvedValue("ADMINISTRADOR");
    mocks.ler.mockResolvedValue({ linhas: [linha("a", "BRISA", ["PLANILHA"]), linha("b", "WIDESYS", ["WIDESYS"]), linha("c", "BRISA", ["BRISA"], "PENDENTE")], decisoes: [] });
    mocks.lotes.mockResolvedValue([{ status: "IMPORTADO", _count: { _all: 3 } }, { status: "PENDENTE", _count: { _all: 5 } }]);
    mocks.captura.mockResolvedValue(null); mocks.analise.mockResolvedValue(null); mocks.excluidos.mockResolvedValue(0); mocks.excel.mockResolvedValue(null);
  });
  it("aplica origem antes da contagem, paginação e totalização", async () => {
    const r = await listarUnificados({ dominio: "MOVIMENTO", origem: "WIDESYS", porPagina: 1 });
    expect(r.total).toBe(1); expect(r.itens[0].chave).toBe("b"); expect(r.resumo.entradas).toBe(100);
    expect(r.resumo.pendentes).toBe(0);
  });
  it.each(["RECEBER", "PAGAR"] as const)("limita a leitura autorizada ao domínio %s", async dominio => {
    mocks.ler.mockResolvedValue({ linhas: [{ ...linha("titulo", "WIDESYS", ["WIDESYS"]), dominio, valor: 1000, pago: 200, aberto: 800 }], decisoes: [] });
    const resultado = await listarTitulosFinanceiros({ dominio, origem: "WIDESYS", porPagina: 100 });
    expect(mocks.ler).toHaveBeenCalledWith(dominio);
    expect(mocks.exigir).toHaveBeenCalledWith("cadastros.sensiveis", { global: true });
    expect(resultado.total).toBe(1);
    expect(resultado.resumo).toMatchObject({ devido: 1000, pago: 200, aberto: 800 });
  });
  it.each(["RECEBER", "PAGAR"] as const)("aplica os limites inclusivos do vencimento em %s sem alterar a consulta por competência", async dominio => {
    const base = { ...linha("inicio", "WIDESYS", ["WIDESYS"]), dominio, competencia: "2026-11", vencimento: "2026-11-18", valor: 1000, pago: 200, aberto: 800 };
    mocks.ler.mockResolvedValue({ linhas: [
      base,
      { ...base, chave: "fim", competencia: "2026-12", vencimento: "2026-12-17", pago: 1000, aberto: 0 },
      { ...base, chave: "anterior", vencimento: "2026-11-17" },
      { ...base, chave: "posterior", competencia: "2026-12", vencimento: "2026-12-18" },
      { ...base, chave: "ausente", estado: "AUSENTE", contabiliza: false },
      { ...base, chave: "vinculada", estado: "VINCULADO", contabiliza: false },
    ], decisoes: [] });
    const filtros = { dominio, de: "2026-11-18", ate: "2026-12-17", porPagina: 1 };
    const lista = await listarTitulosFinanceiros(filtros);
    expect(lista).toMatchObject({ total: 2, paginas: 2, itens: [{ chave: "fim" }], resumo: { devido: 2000, pago: 1200, aberto: 800 } });
    expect(await listarUnificados(filtros)).toEqual(lista);
    expect(await listarTitulosFinanceiros({ ...filtros, pagina: 2 })).toMatchObject({ itens: [{ chave: "inicio" }], resumo: lista.resumo });
    expect(await listarTitulosFinanceiros({ ...filtros, mes: "2026-11" })).toMatchObject({ total: 1, itens: [{ chave: "inicio" }] });
    expect(await listarTitulosFinanceiros({ dominio, mes: "2026-11" })).toMatchObject({ total: 2, resumo: { devido: 2000, pago: 400, aberto: 1600 } });
    expect(await listarTitulosFinanceiros({ ...filtros, estado: "AUSENTE" })).toMatchObject({ total: 1, itens: [{ chave: "ausente" }], resumo: { devido: 0, pago: 0, aberto: 0 } });
  });
  it.each(["RECEBER", "PAGAR"] as const)("filtra %s por saldo antes de paginar e totalizar", async dominio => {
    const base = { ...linha("parcial", "WIDESYS", ["WIDESYS"]), dominio, valor: 1000, pago: 200, aberto: 800, vencimento: "2020-01-01" };
    mocks.ler.mockResolvedValue({ linhas: [
      base, { ...base, chave: "futura", vencimento: "2099-01-01", pago: 0, aberto: 1000 },
      { ...base, chave: "quitada", pago: 1000, aberto: 0 },
      { ...base, chave: "sem saldo informado", aberto: null },
      { ...base, chave: "cancelada", cancelado: true, contabiliza: false },
      { ...base, chave: "duplicata", estado: "VINCULADO", contabiliza: false },
      { ...base, chave: "incerta", estado: "QUARENTENA", contabiliza: false },
    ], decisoes: [] });
    const abertas = await listarTitulosFinanceiros({ dominio, situacao: "aberto", porPagina: 1 });
    expect(abertas).toMatchObject({ total: 2, paginas: 2, resumo: { devido: 2000, pago: 200, aberto: 1800, vencidos: 1 } });
    const vencidas = await listarTitulosFinanceiros({ dominio, vencidos: true });
    expect(vencidas).toMatchObject({ total: 1, itens: [{ chave: "parcial", vencido: true }], resumo: { aberto: 800 } });
    const pagas = await listarTitulosFinanceiros({ dominio, situacao: "quitado" });
    expect(pagas).toMatchObject({ total: 1, itens: [{ chave: "quitada", vencido: false }], resumo: { pago: 1000, aberto: 0 } });
  });
  it("não consulta a lista financeira antes da autorização", async () => {
    mocks.exigir.mockRejectedValue(new Error("NEGADO"));
    await expect(listarTitulosFinanceiros({ dominio: "PAGAR" })).rejects.toThrow("NEGADO");
    expect(mocks.ler).not.toHaveBeenCalled();
  });
  it("não confunde pendências da importação com pendências operacionais", async () => {
    const r = await organizacaoDosDados();
    expect(r.pendentes).toBe(1); expect(r.planilhas.pendentes).toBe(5);
    expect(r.ultimoWidesys).toBeNull(); expect(r.ultimaAnalise).toBeNull();
    expect(JSON.stringify(r)).not.toContain('"titulo"'); expect(JSON.stringify(r)).not.toContain('"campos"');
    expect(mocks.exigir).toHaveBeenCalledWith("unificacao.ver", { global: true });
    expect(mocks.exigir).toHaveBeenCalledWith("cadastros.sensiveis", { global: true });
    expect(mocks.lotes).toHaveBeenCalledWith({ by: ["status"], where: { reservado: false }, _count: { _all: true } });
  });
  it("nega antes de consultar dados de importação", async () => {
    mocks.exigir.mockRejectedValue(new Error("NEGADO"));
    await expect(organizacaoDosDados()).rejects.toThrow("NEGADO");
    expect(mocks.ler).not.toHaveBeenCalled(); expect(mocks.lotes).not.toHaveBeenCalled();
  });
});
