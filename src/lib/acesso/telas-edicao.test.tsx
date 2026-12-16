import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoliticaAcesso } from "./politica";
import { podeExibirAcao } from "@/components/acao-autorizada";
const mocks = vi.hoisted(() => ({ acesso: vi.fn(), empreendimentos: vi.fn(), editarEmpreendimento: vi.fn(), unidades: vi.fn(), editarUnidade: vi.fn(), contarUnidades: vi.fn(), politica: null as PoliticaAcesso | null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("./servidor", () => ({ acessoAtual: mocks.acesso, exigirPaginaAcesso: vi.fn() }));
vi.mock("../db", () => ({ prisma: {
  empreendimento: { findMany: mocks.empreendimentos, findFirst: mocks.editarEmpreendimento },
  unidade: { findMany: mocks.unidades, findFirst: mocks.editarUnidade, count: mocks.contarUnidades },
} }));
vi.mock("../governanca/filtros", () => ({ filtroGovernanca: vi.fn().mockResolvedValue({ id: { notIn: ["excluido"] } }) }));
// O link RSC tem testes próprios; este teste verifica a política real das páginas/formulários.
vi.mock("@/components/excluir-registro-link", () => ({
  ExcluirRegistroLink: () => mocks.politica && podeExibirAcao(mocks.politica, { permissao: "governanca.editar", perfis: ["ADMINISTRADOR"] })
    ? <a href="/cadastros/governanca?modo=excluir">Excluir da plataforma</a> : null,
}));
vi.mock("../consultas/locacao", () => ({ TIPOS_UNIDADE: ["comercial", "residencial", "temporada"] }));
vi.mock("@/app/(app)/cadastros/actions", () => ({
  atualizarEmpreendimento: vi.fn(), criarEmpreendimento: vi.fn(), definirStatusEmpreendimento: vi.fn(),
  salvarUnidadeNaTela: vi.fn(), atualizarUnidade: vi.fn(), criarUnidade: vi.fn(), definirStatusUnidade: vi.fn(),
}));
import PaginaCadastros from "@/app/(app)/cadastros/page";
import PaginaEmpreendimentos from "@/app/(app)/cadastros/empreendimentos/page";
import PaginaUnidades from "@/app/(app)/cadastros/unidades/page";
import { montarPolitica } from "./politica";

function conceder(permissoes: string[] = []) {
  mocks.politica = montarPolitica({ id: "consulta", perfil: "FINANCEIRO", ativo: true, acessoGlobal: true,
    permissoesExtras: JSON.stringify(permissoes), permissoesNegadas: "[]", regrasAcesso: [],
  });
  mocks.acesso.mockResolvedValue(mocks.politica);
}
const empreendimento = { id: "emp", nome: "Edifício autorizado", ativo: true, unidades: [] };
const unidade = { id: "un", identificacao: "Sala autorizada", empreendimentoId: "emp", empreendimento, ativo: true, tipo: "comercial", contratos: [], _count: { contratos: 0 } };

describe("cadastros em modo de consulta", () => {
  beforeEach(() => {
    vi.clearAllMocks(); conceder();
    mocks.empreendimentos.mockResolvedValue([empreendimento]);
    mocks.editarEmpreendimento.mockResolvedValue(empreendimento);
    mocks.unidades.mockResolvedValue([unidade]);
    mocks.editarUnidade.mockResolvedValue(unidade);
    mocks.contarUnidades.mockResolvedValue(1);
  });

  it("empreendimentos não busca edição via URL nem exibe cadastro/status/editar", async () => {
    const html = renderToStaticMarkup(await PaginaEmpreendimentos({ searchParams: Promise.resolve({ editar: "emp" }) }));
    expect(html).toContain("Edifício autorizado");
    expect(html).toContain("Filtrar");
    expect(html).not.toContain("Novo empreendimento");
    expect(html).not.toContain("Editar empreendimento");
    expect(html).not.toContain(">Editar<");
    expect(html).not.toContain("Desativar");
    expect(html).not.toContain("Excluir da plataforma");
    expect(mocks.editarEmpreendimento).not.toHaveBeenCalled();
  });

  it("imóveis não busca edição via URL nem exibe cadastro/status/contrato novo", async () => {
    const html = renderToStaticMarkup(await PaginaUnidades({ searchParams: Promise.resolve({ editar: "un" }) }));
    expect(html).toContain("Sala autorizada");
    expect(html).toContain("Filtrar");
    expect(html).not.toContain("Novo imóvel");
    expect(html).not.toContain("Editar imóvel");
    expect(html).not.toContain(">Editar<");
    expect(html).not.toContain("Novo contrato");
    expect(html).not.toContain("Desativar");
    expect(html).not.toContain("Excluir da plataforma");
    expect(mocks.editarUnidade).not.toHaveBeenCalled();
  });

  it("edição explicitamente concedida mantém o formulário de imóveis", async () => {
    conceder(["cadastros.editar", "governanca.editar"]);
    const html = renderToStaticMarkup(await PaginaUnidades({ searchParams: Promise.resolve({ editar: "un" }) }));
    expect(mocks.editarUnidade).toHaveBeenCalledWith({ where: { AND: [{ id: "un" }, { id: { notIn: ["excluido"] } }] }, include: { empreendimento: true } });
    expect(html).toContain("Editar imóvel");
    expect(html).toContain("Salvar alterações");
    expect(html).not.toContain("Novo contrato");
    expect(html).not.toContain("Excluir da plataforma");
    expect(html).not.toContain("modo=excluir");
  });

  it("permite escolher outro empreendimento ao editar imóvel com contratos", async () => {
    conceder(["cadastros.editar"]);
    const comContratos = { ...unidade, _count: { contratos: 2 } };
    mocks.unidades.mockResolvedValue([comContratos]);
    mocks.editarUnidade.mockResolvedValue(comContratos);
    mocks.empreendimentos.mockResolvedValue([
      empreendimento,
      { ...empreendimento, id: "destino", nome: "Outro empreendimento" },
    ]);

    const html = renderToStaticMarkup(await PaginaUnidades({ searchParams: Promise.resolve({ editar: "un" }) }));
    const seletor = html.match(/<select[^>]*id="empreendimento-unidade"[^>]*>[\s\S]*?<\/select>/)?.[0];
    expect(seletor).toBeDefined();
    expect(seletor).not.toContain("disabled");
    expect(seletor).toContain('value="destino"');
    expect(seletor).toContain('aria-describedby="orientacao-troca-empreendimento"');
    expect(html).toContain("Você pode trocar o empreendimento mesmo com contratos.");
    expect(html).toContain("inclusive anteriores");
    expect(html).toContain("Fechamentos já concluídos não serão alterados.");
    expect(html).not.toContain("mas não de empreendimento");
    expect(html).toContain("Salvar alterações");
  });

  it("o resumo oferece atalhos de cadastro só quando o destino permite a operação", async () => {
    const consulta = renderToStaticMarkup(await PaginaCadastros());
    expect(consulta).toContain("/cadastros/unidades");
    expect(consulta).toContain("/cadastros/locatarios");
    expect(consulta).not.toContain("/cadastros/pessoas");
    expect(consulta).not.toContain("/cadastros/fornecedores");
    expect(consulta).not.toContain("?novo=1");
    conceder(["cadastros.editar", "cadastros.sensiveis", "contratos.editar"]);
    const html = renderToStaticMarkup(await PaginaCadastros());
    for (const area of ["unidades", "empreendimentos", "pessoas", "locatarios", "fornecedores"]) {
      expect(html).toContain(`/cadastros/${area}?novo=1`);
    }
    expect(html).toContain("/contratos/novo");
    expect(html).not.toContain("Lixeira");
  });

  it("abre os atalhos de criação apenas para quem pode editar", async () => {
    const params = { searchParams: Promise.resolve({ novo: "1", empreendimento: "emp" }) };
    expect(renderToStaticMarkup(await PaginaUnidades(params))).not.toContain("Cadastrar imóvel");
    expect(renderToStaticMarkup(await PaginaEmpreendimentos(params))).not.toContain("Novo empreendimento");
    conceder(["cadastros.editar"]);
    const html = renderToStaticMarkup(await PaginaUnidades(params));
    expect(html).toContain("Cadastrar imóvel");
    expect(html).toMatch(/<option [^>]*value="emp"[^>]*selected/);
    expect(renderToStaticMarkup(await PaginaEmpreendimentos(params))).toContain("<dialog");
    expect(renderToStaticMarkup(await PaginaUnidades({ searchParams: Promise.resolve({}) }))).not.toContain("<dialog");
  });
});
