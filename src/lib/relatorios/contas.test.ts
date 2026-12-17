import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoliticaAcesso } from "../acesso/politica";
import type { LinhaUnificada } from "../unificacao/tipos";

const mocks = vi.hoisted(() => ({
  acesso: vi.fn(), exigir: vi.fn(), operacao: vi.fn(), classificacoes: vi.fn(), referencias: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEGADO"); } }));
vi.mock("../acesso/servidor", () => ({ acessoAtual: mocks.acesso, exigirPermissaoAcesso: mocks.exigir }));
vi.mock("../autorizacao", () => ({
  perfilAtual: async () => (await mocks.acesso()).perfil,
  perfilPodeVerComissoes: (perfil: string) => perfil === "ADMINISTRADOR",
}));
vi.mock("../consultas/operacao-na-requisicao", () => ({ operacaoNaRequisicao: mocks.operacao }));
vi.mock("../db", () => ({ prisma: {
  despesaDocumento: { findMany: mocks.classificacoes },
  tituloFinanceiroLegado: { findMany: mocks.referencias },
} }));

import { listarTitulosFinanceiros } from "../consultas/unificacao";
import { consultarContas, podeExportarContas } from "./contas";

const financeiro: PoliticaAcesso = {
  usuarioId: "operador", perfil: "FINANCEIRO", ativo: true, global: true, regras: [],
  permissoes: ["cadastros.sensiveis", "financeiro.ver", "relatorios.exportar"],
};
function titulo(id: string, extra: Partial<LinhaUnificada> = {}): LinhaUnificada {
  const chave = `WIDESYS:${extra.dominio ?? "PAGAR"}:${id}`;
  return {
    chave, dominio: "PAGAR", origem: "WIDESYS", origemId: id, titulo: id, descricao: "Manutenção",
    href: null, hash: "hash-interno", qualidade: "OK", motivos: [], campos: {}, nomeNorm: id, estado: "ATIVO",
    origens: ["WIDESYS"], fontes: [chave], versao: 1, candidatos: [], avisos: [], contabiliza: true, divergencias: [],
    competencia: "2026-10", vencimento: "2026-11-04", data: "2026-11-03", valor: 1215, pago: 1215, aberto: 0, ...extra,
  };
}
function fotografar(linhas: LinhaUnificada[]) {
  mocks.operacao.mockResolvedValue({ fontes: linhas, linhas, decisoes: [] });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.acesso.mockResolvedValue(financeiro);
  mocks.classificacoes.mockResolvedValue([]);
  mocks.referencias.mockResolvedValue([]);
});

describe("exportação das contas a pagar e a receber", () => {
  it.each(["PAGAR", "RECEBER"] as const)("lê todas as páginas de %s uma única vez e respeita competências descontínuas", async dominio => {
    const outubro = Array.from({ length: 124 }, (_, i) => titulo(String(i), { dominio }));
    fotografar([...outubro, titulo("nov", { dominio, competencia: "2026-11" }),
      titulo("dez", { dominio, competencia: null, vencimento: "2026-12-01" })]);
    const params = new URLSearchParams("mes=2026-11&pagina=2&porPagina=25");
    const linhas = await consultarContas(dominio, ["2026-10", "2026-12", "2026-10"], params);
    expect(mocks.operacao).toHaveBeenCalledTimes(1);
    expect(mocks.operacao).toHaveBeenCalledWith(dominio);
    expect(mocks.referencias).toHaveBeenCalledTimes(1);
    expect(linhas).toHaveLength(125);
    expect(new Set(linhas.map(linha => linha.id)).size).toBe(125);
    expect(linhas[0]).toMatchObject({ id: "dez", competencia: "2026-12" });
    expect(linhas[1]).toMatchObject({ competencia: "2026-10", vencimento: "2026-11-04", dataPagamento: "2026-11-03",
      situacao: dominio === "PAGAR" ? "Pago" : "Recebido", devido: 1215, pago: 1215, aberto: 0 });
    expect(linhas.reduce((t, l) => t + l.pago, 0)).toBe(125 * 1215);
    expect(mocks.exigir).toHaveBeenCalledWith("relatorios.exportar", { global: true });
    expect(mocks.exigir).toHaveBeenCalledWith("cadastros.sensiveis", { global: true });
    const tela = await listarTitulosFinanceiros({ dominio, mes: "2026-10", porPagina: 200 });
    expect(tela.itens).toHaveLength(100);
    expect(tela.competenciasDisponiveis).toEqual(["2026-12", "2026-11", "2026-10"]);
  });

  it("preserva a situação, a pesquisa e o vencimento sem tratar uma baixa parcial como quitação", async () => {
    const parcial = { baixaLocalWidesys: true, vencimento: "2020-01-20", pago: 215, aberto: 1000 };
    fotografar([titulo("Saúde", parcial), titulo("Outra", parcial), titulo("SAUDE B", { ...parcial, vencimento: "2020-01-21" }),
      titulo("SAUDE C", { vencimento: "2020-01-20" })]);
    const filtros = new URLSearchParams("vencidos=1&situacao=quitado&de=2020-01-20&ate=2020-01-20&q=saude");
    expect(await consultarContas("PAGAR", [], filtros)).toMatchObject([
      { titulo: "Saúde", pago: 215, aberto: 1000, situacao: "Vencido · parcial", contabiliza: true },
    ]);
    expect(await consultarContas("PAGAR", [], new URLSearchParams("situacao=quitado"))).toMatchObject([{ titulo: "SAUDE C" }]);
    expect(await consultarContas("PAGAR", [], new URLSearchParams("situacao=aberto"))).toHaveLength(3);
  });

  it("mantém as exceções fora dos totais e os registros ausentes somente no filtro explícito", async () => {
    fotografar([titulo("a"), titulo("b", { estado: "AUSENTE", contabiliza: false }),
      titulo("c", { estado: "QUARENTENA", contabiliza: false }), titulo("d", { cancelado: true, contabiliza: false }),
      titulo("e", { informativo: true, contabiliza: false })]);
    const linhas = await consultarContas("PAGAR", [], new URLSearchParams());
    expect(linhas.map(l => l.situacao)).toEqual(["Pago", "Dado inconsistente", "Cancelado", "Somente consulta"]);
    expect(linhas.filter(l => l.contabiliza).map(l => l.id)).toEqual(["a"]);
    expect(await consultarContas("PAGAR", [], new URLSearchParams("estado=AUSENTE"))).toMatchObject([
      { id: "b", situacao: "Ausente na origem", contabiliza: false },
    ]);
  });

  it("restringe títulos, vínculos, meses, descrições e campos à visibilidade do usuário", async () => {
    const restrito = titulo("sigiloso", { competencia: "2026-09", restrito: true });
    fotografar([restrito, titulo("copia", { fontes: [restrito.chave] }), titulo("publico", {
      campos: { documento: { rotulo: "Documento", valor: "cpf-reservado" } },
    })]);
    mocks.classificacoes.mockResolvedValue([{ origemChave: "WIDESYS:PAGAR:publico", categoriaCodigo: "PROGRAMA_WIDESYS",
      destinoCusto: "ADMINISTRADORA", restrita: false }]);
    mocks.referencias.mockResolvedValue([{ id: "publico", legadoId: "4498" }]);
    const linhas = await consultarContas("PAGAR", [], new URLSearchParams());
    expect(linhas).toMatchObject([{ id: "4498", titulo: "publico", descricao: expect.stringContaining("Programa Widesys") }]);
    expect(mocks.referencias.mock.calls[0][0].where.id.in).toEqual(["publico"]);
    expect(JSON.stringify(linhas)).not.toMatch(/sigiloso|cpf-reservado|hash-interno/);
    expect((await listarTitulosFinanceiros({ dominio: "PAGAR" })).competenciasDisponiveis).toEqual(["2026-10"]);
    mocks.acesso.mockResolvedValue({ ...financeiro, perfil: "ADMINISTRADOR" });
    expect(await consultarContas("PAGAR", ["2026-09"], new URLSearchParams())).toMatchObject([{ id: "sigiloso" }]);
  });

  it("preserva a referência de uma conta manual sem consultar o Widesys", async () => {
    fotografar([titulo("id-manual", { origem: "BRISA", origens: ["MANUAL"] })]);
    const linhas = await consultarContas("PAGAR", [], new URLSearchParams());
    expect(linhas).toMatchObject([{ id: "id-manual", origem: "Cadastro manual Brisa" }]);
    expect(mocks.referencias).not.toHaveBeenCalled();
  });

  it("nega escopo parcial, perfil incompatível ou permissão revogada antes de carregar dados", async () => {
    const negados: PoliticaAcesso[] = [
      { ...financeiro, ativo: false }, { ...financeiro, global: false }, { ...financeiro, perfil: "OPERADOR" },
      { ...financeiro, regras: [{ tipo: "PESSOA", recursoId: "x", efeito: "BLOQUEAR" }] },
      ...financeiro.permissoes.map(negada => ({ ...financeiro, permissoes: financeiro.permissoes.filter(p => p !== negada) })),
    ];
    for (const acesso of negados) {
      mocks.acesso.mockResolvedValue(acesso);
      expect(podeExportarContas(acesso)).toBe(false);
      await expect(consultarContas("RECEBER", [], new URLSearchParams())).rejects.toThrow("NEGADO");
    }
    expect(mocks.operacao).not.toHaveBeenCalled();
  });
});
