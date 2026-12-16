import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ editor: vi.fn(), acesso: vi.fn() }));
vi.mock("@/lib/acesso/servidor", () => ({
  acessoAtual: mocks.acesso, exigirPaginaAcesso: vi.fn(), exigirPermissaoAcesso: vi.fn(),
}));
vi.mock("@/lib/despesas/servico", () => ({ obterEditorDespesa: mocks.editor }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/app/(app)/financeiro/contas-a-pagar/categorias-actions", () => ({ gravarCategoriaDespesa: vi.fn() }));
vi.mock("@/app/(app)/cadastros/fornecedores/actions", () => ({ pesquisarFornecedores: vi.fn(), salvarCadastroFornecedor: vi.fn(), usarPessoaComoFornecedor: vi.fn() }));
vi.mock("./actions", () => ({ salvarDespesaManual: vi.fn() }));
import PaginaNovaContaPagar from "./page";

const editor = {
  categorias: [{ codigo: "IMPOSTOS", rotulo: "Impostos" }, { codigo: "OUTRA", rotulo: "Inativa", ativa: false }],
  empreendimentos: [{ id: "a", nome: "A" }, { id: "b", nome: "B" }],
  contas: [{ id: "conta", apelido: "Conta teste" }], permitePagamento: true,
  gerenciaCategorias: true, permiteCadastrarFornecedor: true,
};

describe("nova conta a pagar", () => {
  it("abre sem pagamento nem rateio e mantém a busca ao voltar ou cancelar", async () => {
    mocks.acesso.mockResolvedValue({ ativo: true, permissoes: ["cadastros.ver", "cadastros.sensiveis"] });
    mocks.editor.mockResolvedValue(editor);
    const voltar = "/financeiro/contas-a-pagar?q=teste";
    const html = renderToStaticMarkup(await PaginaNovaContaPagar({ searchParams: Promise.resolve({ voltar }) }));
    expect(html.match(/href="\/financeiro\/contas-a-pagar\?q=teste"/g)).toHaveLength(2);
    for (const texto of ["Novo fornecedor", "Nova categoria", "Impostos", "Já paguei", "Dividir entre empreendimentos", "Salvar conta a pagar"]) {
      expect(html).toContain(texto);
    }
    for (const texto of ["Inativa", "Conta teste", 'name="dataPagamento"', 'name="rateioValor"']) expect(html).not.toContain(texto);
  });

  it("não oferece dados ou ações de caixa e cadastro sem permissão", async () => {
    mocks.acesso.mockResolvedValue({ ativo: true, permissoes: [] });
    mocks.editor.mockResolvedValue({ ...editor, permitePagamento: false, gerenciaCategorias: false });
    const html = renderToStaticMarkup(await PaginaNovaContaPagar());
    for (const texto of ["Novo fornecedor", "Nova categoria", "Já paguei", "Conta teste", "busque pelo CPF"]) expect(html).not.toContain(texto);
    expect(html).toContain('name="fornecedor"');
  });
});
