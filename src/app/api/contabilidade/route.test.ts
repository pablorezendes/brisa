import { beforeEach, describe, expect, it, vi } from "vitest";
import { montarPolitica } from "@/lib/acesso/politica";
import { iniciais } from "@/lib/contabilidade/dominio";

// Simulamos apenas sessão, base de dados e leitura do financeiro. As guardas,
// a segregação por empresa, os livros e os três geradores são os da aplicação.
const mocks = vi.hoisted(() => ({
  acesso: vi.fn(), transacao: vi.fn(), fatos: vi.fn(),
  tx: {
    usuario: { findUnique: vi.fn() }, empresaContabil: { findMany: vi.fn() },
    contaContabil: { findMany: vi.fn() }, origemContabil: { findMany: vi.fn() },
    regraDistribuicaoContabil: { count: vi.fn() },
    partidaContabil: { findMany: vi.fn() }, periodoContabil: { findMany: vi.fn() },
    eventoContabil: { findMany: vi.fn() },
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso }));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: mocks.transacao } }));
vi.mock("@/lib/contabilidade/fontes", () => ({ lerFatos: mocks.fatos }));
import { GET } from "./route";

const contador = {
  id: "contador-teste", perfil: "CONTABILIDADE", ativo: true, acessoGlobal: true,
  permissoesExtras: "[]", permissoesNegadas: "[]", regrasAcesso: [],
};
const empresa = { id: "empresa-teste", nome: "Locações Teste", cnpj: "12345678000195", inicio: "2026-10" };
const partida = {
  chave: "chave-interna", data: "2026-10-11", mes: "2026-10", historico: "Serviço prestado",
  referencia: "NF 02", origem: "Manual", centro: "Matriz", debito: "1.01", credito: "4.01", valor: 12345,
  usuarioId: "autor-interno",
};
const { tx } = mocks;
function baixar(filtros: Record<string, string> = {}) {
  const q = new URLSearchParams({ empresa: empresa.id, livro: "diario", mes: "2026-10", formato: "csv", ...filtros });
  return GET(new Request("https://brisa.test/api/contabilidade?" + q));
}
function privado(r: Response, status: number) {
  expect(r.status).toBe(status);
  expect(r.headers.get("Cache-Control")).toBe("private, no-store");
  expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
  if (status !== 200) expect(r.headers.has("Content-Disposition")).toBe(false);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.acesso.mockResolvedValue(montarPolitica(contador));
  mocks.transacao.mockImplementation(fn => fn(tx));
  mocks.fatos.mockResolvedValue([]);
  tx.usuario.findUnique.mockResolvedValue(contador);
  tx.empresaContabil.findMany.mockResolvedValue([empresa]);
  tx.contaContabil.findMany.mockResolvedValue(iniciais);
  tx.partidaContabil.findMany.mockResolvedValue([partida]);
  tx.origemContabil.findMany.mockResolvedValue([]);
  tx.regraDistribuicaoContabil.count.mockResolvedValue(0);
  tx.periodoContabil.findMany.mockResolvedValue([]);
  tx.eventoContabil.findMany.mockResolvedValue([]);
});

describe("GET /api/contabilidade", () => {
  it.each([
    { ativo: false }, { acessoGlobal: false }, { permissoesNegadas: '["relatorios.exportar"]' },
    { perfil: "FINANCEIRO", permissoesExtras: '["contabilidade.ver","relatorios.exportar"]' },
  ])("recusa sessão sem acesso antes de consultar o banco (%j)", async parcial => {
    mocks.acesso.mockResolvedValue(montarPolitica({ ...contador, ...parcial }));
    privado(await baixar(), 403);
    expect(mocks.transacao).not.toHaveBeenCalled();
  });

  it("revalida o acesso dentro da transação se a exportação foi revogada", async () => {
    tx.usuario.findUnique.mockResolvedValue({ ...contador, permissoesNegadas: '["relatorios.exportar"]' });
    privado(await baixar(), 403);
    expect(tx.usuario.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: contador.id } }));
    expect(tx.empresaContabil.findMany).not.toHaveBeenCalled();
  });

  it("recusa empresa fora dos CNPJs autorizados ao contador, sem consultar partidas ou expor a carteira", async () => {
    const r = await baixar({ empresa: "outra-empresa" });
    privado(r, 403);
    expect(tx.empresaContabil.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { acessos: { some: { usuarioId: contador.id } } },
    }));
    expect(tx.partidaContabil.findMany).not.toHaveBeenCalled();
    expect(mocks.fatos).not.toHaveBeenCalled();
    expect(await r.text()).not.toMatch(/outra-empresa|Locações Teste|12345678/);
  });

  it.each<Record<string, string>>([
    { mes: "2026-13" }, { livro: "constructor" }, { formato: "html" }, { empresa: "" }, { empresa: "x".repeat(65) },
  ])("descarta filtro inválido (%j) antes de carregar dados", async filtro => {
    privado(await baixar(filtro), 400);
    expect(mocks.transacao).not.toHaveBeenCalled();
  });

  it("aceita conta somente no razão e dentro do plano da empresa", async () => {
    privado(await baixar({ conta: "1.01" }), 400);
    privado(await baixar({ livro: "razao", conta: "9.99" }), 400);
    tx.partidaContabil.findMany.mockResolvedValue([
      partida, { ...partida, chave: "outra", debito: "1.02", historico: "Outra conta" },
    ]);
    const r = await baixar({ livro: "razao", conta: "1.01" });
    privado(r, 200);
    const csv = await r.text();
    expect(csv).toContain("Serviço prestado");
    expect(csv).not.toContain("Outra conta");
  });

  it("bloqueia exportação ao contador quando o financeiro mudou após o fechamento", async () => {
    tx.periodoContabil.findMany.mockResolvedValue([{ mes: "2026-10", assinatura: "anterior" }]);
    privado(await baixar(), 409);
  });

  it("retorna erro genérico sem expor detalhes internos da base", async () => {
    tx.partidaContabil.findMany.mockRejectedValue(new Error("Detalhe reservado sobre outra empresa"));
    const r = await baixar();
    privado(r, 500);
    expect(await r.text()).not.toContain("Detalhe reservado");
  });

  it("limita o diário à empresa, competência e partidas confirmadas, sem chaves internas", async () => {
    tx.partidaContabil.findMany.mockResolvedValue([
      partida, { ...partida, chave: "posterior", mes: "2026-11", data: "2026-11-11", historico: "Posterior" },
      { ...partida, chave: "pendente", assinatura: "desatualizada", historico: "Pendente" },
    ]);
    const r = await baixar();
    privado(r, 200);
    expect(tx.partidaContabil.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { empresaId: empresa.id } }));
    expect(mocks.fatos).toHaveBeenCalledWith(tx, "2026-10", new Set([empresa.cnpj]));
    const csv = await r.text();
    expect(csv).toContain("Locações Teste · 12.345.678/0001-95");
    expect(csv).toContain("Prévia parcial");
    expect(csv).toContain("Serviço prestado");
    expect(csv.match(/123,45/g)).toHaveLength(1);
    expect(csv).not.toMatch(/Posterior|Pendente|chave-interna|autor-interno|contador-teste|empresa-teste/);
  });

  it.each([
    ["diario", "csv", "text/csv; charset=utf-8", "efbbbf"],
    ["balanco", "pdf", "application/pdf", "25504446"],
    ["dre", "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "504b0304"],
  ])("entrega %s em %s com nome controlado e cabeçalhos privados", async (livro, formato, mime, inicio) => {
    const r = await baixar({ livro, formato, nome: "informacao-privada" });
    privado(r, 200);
    expect(r.headers.get("Content-Type")).toBe(mime);
    expect(r.headers.get("Content-Disposition")).toBe(
      'attachment; filename="brisa-' + livro + '-12345678000195-2026-10.' + formato + '"',
    );
    expect(Buffer.from(await r.arrayBuffer()).subarray(0, inicio.length / 2).toString("hex")).toBe(inicio);
  });
});
