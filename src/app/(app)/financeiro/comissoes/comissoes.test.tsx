import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pagina: vi.fn(), administrador: vi.fn(), permissao: vi.fn(), transacao: vi.fn(),
  painel: vi.fn(), apurar: vi.fn(), gravar: vi.fn(), revalidar: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/acesso/servidor", () => ({ exigirPaginaAcesso: mocks.pagina, exigirPermissaoAcesso: mocks.permissao }));
vi.mock("@/lib/autorizacao", () => ({ exigirAcessoComissoes: mocks.administrador }));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: mocks.transacao } }));
vi.mock("@/lib/comissoes/regras", () => ({ consultarPainelRegras: mocks.painel, salvarRegras: mocks.gravar }));
vi.mock("@/lib/comissoes/consulta", () => ({ consultarComissoes: mocks.apurar }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidar }));

import ComissoesPage from "./page";
import ComissaoConteudo from "./_conteudo";
import { gravarTaxas } from "./actions";

const painel = {
  mes: "2028-02", versao: "v1", padrao: 1000, fechado: false,
  linhas: [{ id: "1", nome: "Edifício A", taxaBps: 705, propria: true, vigencia: "2028-01", proxima: null }],
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.transacao.mockImplementation(async fn => fn({}));
  mocks.painel.mockResolvedValue(painel);
  mocks.apurar.mockResolvedValue({ linhas: [], semBase: 3 });
  mocks.permissao.mockResolvedValue({ usuarioId: "admin" });
});

describe("Comissões no Financeiro", () => {
  it("interrompe leitura e ação direta antes de acessar dados sem autorização", async () => {
    mocks.administrador.mockRejectedValue(new Error("NEGADO"));
    await expect(ComissoesPage({ searchParams: Promise.resolve({ configurar: "1" }) })).rejects.toThrow("NEGADO");
    await expect(gravarTaxas("2028-02", "v1", [])).rejects.toThrow("NEGADO");
    expect(mocks.pagina).toHaveBeenCalledWith("/financeiro/comissoes");
    expect(mocks.permissao).toHaveBeenCalledWith("comissoes.ver", { global: true });
    expect(mocks.transacao).not.toHaveBeenCalled();
    expect(mocks.revalidar).not.toHaveBeenCalled();
  });

  it("oferece edição por empreendimento e em lote, com sigilo inicial e exportação da vigência exibida", async () => {
    const html = renderToStaticMarkup(await ComissaoConteudo({ filtros: { configurar: "1", mes: "2028-02" } }));
    expect(html).toContain("Taxa a aplicar em Edifício A");
    expect(html).toContain("Preencher todos");
    expect(html).toContain("Voltar ao padrão");
    expect(html).toContain("Ver valores");
    expect(html).not.toContain('value="7,05"');
    for (const formato of ["pdf", "xlsx"]) {
      expect(html).toContain("tipo=taxas-comissao&amp;de=2028-02-01&amp;ate=2028-02-29&amp;formato=" + formato);
    }
    expect(mocks.apurar).not.toHaveBeenCalled();
  });

  it("mostra a competência fechada sem botão de salvar", async () => {
    mocks.painel.mockResolvedValue({ ...painel, fechado: true });
    const html = renderToStaticMarkup(await ComissaoConteudo({ filtros: { configurar: "1", mes: "2028-02" } }));
    expect(html).toContain("Competência fechada");
    expect(html).not.toContain("Salvar alterações");
  });

  it("preserva intervalos antigos e explica o que ficou fora da apuração", async () => {
    const html = renderToStaticMarkup(await ComissaoConteudo({ filtros: { de: "2028-01-13", ate: "2028-03-07" } }));
    expect(mocks.apurar).toHaveBeenCalledWith({}, "2028-01-01", "2028-03-31");
    expect(html).toContain("3 recebimentos fora do cálculo");
    expect(html).toContain("Configurar comissões");
    for (const formato of ["pdf", "xlsx"]) {
      expect(html).toContain("tipo=comissoes&amp;de=2028-01-01&amp;ate=2028-03-31&amp;formato=" + formato);
    }
  });
});
