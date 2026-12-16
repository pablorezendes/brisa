import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DadosPolitica } from "./politica";

const mocks = vi.hoisted(() => ({ usuario: vi.fn(), operacao: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (f: unknown) => f }));
vi.mock("../auth", () => ({ exigirSessao: async () => ({ sub: "sintetico" }) }));
vi.mock("../db", () => ({ prisma: { usuario: { findUnique: mocks.usuario } } }));
vi.mock("../despesas/servico", () => ({ obterEditorDespesa: mocks.operacao, salvarDespesa: mocks.operacao }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NEGADO"); },
  redirect: () => { throw new Error("SEM_SESSAO"); },
}));

import { exigirPaginaAcesso, exigirPermissaoAcesso } from "./servidor";
import { carregarRateioDespesa, salvarRateioDespesa } from "@/app/(app)/financeiro/contas-a-pagar/rateio-actions";
import { salvarDespesaManual } from "@/app/(app)/financeiro/contas-a-pagar/novo/actions";

function usuario(dados: Partial<DadosPolitica>) {
  const politica: DadosPolitica = {
    id: "sintetico", ativo: true, perfil: "FINANCEIRO", acessoGlobal: true, regrasAcesso: [],
    permissoesExtras: '["financeiro.ver","despesas.ver","despesas.editar","cadastros.sensiveis","comissoes.ver"]',
    permissoesNegadas: "[]", ...dados,
  };
  mocks.usuario.mockResolvedValue(politica);
}

describe("controle operacional no servidor", () => {
  beforeEach(() => vi.clearAllMocks());
  it.each(["SOCIO", "CONSULTA", "CONTABILIDADE"])("mantém %s na carteira mesmo com uma permissão global de leitura", async perfil => {
    usuario({ perfil });
    await expect(exigirPaginaAcesso("/carteira")).resolves.toBeUndefined();
    await expect(exigirPaginaAcesso("/financeiro/contas-a-pagar")).rejects.toThrow("NEGADO");
    await expect(exigirPermissaoAcesso("despesas.ver", { global: true })).rejects.toThrow("NEGADO");
    await expect(carregarRateioDespesa({ origemChave: "WIDESYS:PAGAR:x" })).rejects.toThrow("NEGADO");
    expect(mocks.operacao).not.toHaveBeenCalled();
  });
  it.each(["cadastros.sensiveis", "financeiro.ver", "despesas.ver"])("revogar %s bloqueia abertura e gravação de despesas e rateios", async negada => {
    usuario({ permissoesNegadas: JSON.stringify([negada]) });
    await expect(carregarRateioDespesa({ origemChave: "WIDESYS:PAGAR:x" })).rejects.toThrow("NEGADO");
    await expect(salvarRateioDespesa({} as Parameters<typeof salvarRateioDespesa>[0])).rejects.toThrow("NEGADO");
    await expect(salvarDespesaManual("teste", {}, new FormData())).rejects.toThrow("NEGADO");
    expect(mocks.operacao).not.toHaveBeenCalled();
  });
  it("mantém acesso financeiro permitido sem conceder comissões e respeita bloqueios posteriores", async () => {
    usuario({});
    await expect(carregarRateioDespesa({ origemChave: "WIDESYS:PAGAR:x" })).resolves.toMatchObject({ ok: true });
    await expect(exigirPermissaoAcesso("comissoes.ver", { global: true })).rejects.toThrow("NEGADO");
    usuario({ regrasAcesso: [{ tipo: "UNIDADE", recursoId: "u", efeito: "BLOQUEAR" }] });
    await expect(carregarRateioDespesa({ origemChave: "WIDESYS:PAGAR:x" })).rejects.toThrow("NEGADO");
    expect(mocks.operacao).toHaveBeenCalledOnce();
    usuario({ perfil: "ADMINISTRADOR" });
    await expect(exigirPermissaoAcesso("comissoes.ver", { global: true })).resolves.toMatchObject({ perfil: "ADMINISTRADOR" });
    usuario({ perfil: "ADMINISTRADOR", ativo: false });
    await expect(exigirPermissaoAcesso("comissoes.ver", { global: true })).rejects.toThrow("SEM_SESSAO");
  });
});
