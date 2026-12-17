import { beforeEach, expect, it, vi } from "vitest";
import type { DadosPolitica } from "@/lib/acesso/politica";

const usuario = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (f: unknown) => f }));
vi.mock("@/lib/db", () => ({ prisma: { usuario: { findUnique: usuario } } }));
vi.mock("@/lib/auth", () => ({ exigirSessao: async () => ({ sub: "teste" }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(url); },
  notFound: () => { throw new Error("acesso negado"); },
}));

import Home from "./page";

const base: DadosPolitica = {
  id: "teste", perfil: "FINANCEIRO", ativo: true, acessoGlobal: true,
  permissoesExtras: "[]", permissoesNegadas: "[]", regrasAcesso: [],
};

beforeEach(() => { usuario.mockResolvedValue(base); });

it.each(["FINANCEIRO", "ADMINISTRADOR", "OPERADOR"])("inicia %s no financeiro", async perfil => {
  usuario.mockResolvedValue({ ...base, perfil });
  await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^\/financeiro$/);
});

it.each(["SOCIO", "CONSULTA"])("mantém %s na carteira", async perfil => {
  usuario.mockResolvedValue({ ...base, perfil });
  await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^\/carteira$/);
});

it("leva o contador autorizado direto ao livro e preserva a carteira quando faltam permissões", async () => {
  const contador = { ...base, perfil: "CONTABILIDADE" };
  usuario.mockResolvedValue(contador);
  await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^\/contabilidade$/);
  for (const dados of [
    { acessoGlobal: false },
    { permissoesNegadas: '["contabilidade.ver"]' },
    { permissoesNegadas: '["financeiro.ver"]' },
    { regrasAcesso: [{ tipo: "UNIDADE", recursoId: "privado", efeito: "BLOQUEAR" }] },
  ]) {
    usuario.mockResolvedValue({ ...contador, ...dados });
    await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^\/carteira$/);
  }
});

it("respeita escopo restrito e revogação do acesso financeiro", async () => {
  usuario.mockResolvedValue({ ...base, acessoGlobal: false });
  await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^\/carteira$/);
  usuario.mockResolvedValue({ ...base, permissoesNegadas: '["financeiro.ver"]' });
  await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^\/executivo$/);
});

it("preserva atalhos do Executivo com mês e ano", async () => {
  await expect(Home({ searchParams: Promise.resolve({ mes: "2026-12" }) })).rejects.toThrow("/executivo?mes=2026-12");
  await expect(Home({ searchParams: Promise.resolve({ ano: "2026" }) })).rejects.toThrow("/executivo?de=2026-01-01&ate=2026-12-31");
});
