import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  usuario: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));
const cookie = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: cookie }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(destino); } }));
import { gerarHashSenha } from "@/lib/auth";
import { limitarLogin } from "@/lib/acesso/protecao-login";
import { criarPrimeiroUsuario, entrar } from "./actions";

const senha = "senha sintética de teste";
const conta = { id: "unidade-de-teste", nome: "Teste", ativo: true, senhaHash: gerarHashSenha(senha), sessaoVersao: 1 };
const codigo = "x".repeat(64);

function formulario() {
  const dados = new FormData();
  dados.set("nome", "Teste");
  dados.set("usuario", " Teste ");
  dados.set("senha", senha);
  dados.set("confirma", senha);
  dados.set("codigo", codigo);
  return dados;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("AUTH_SECRET", "y".repeat(64));
  vi.stubEnv("BRISA_CODIGO_INICIAL", codigo);
  db.usuario.findUnique.mockResolvedValue(conta);
  db.usuario.count.mockResolvedValue(0);
  db.usuario.create.mockResolvedValue(conta);
  db.$transaction.mockImplementation(executar => executar(db));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("login", () => {
  it("mantém o login existente sem o código inicial", async () => {
    vi.stubEnv("BRISA_CODIGO_INICIAL", undefined);
    const dados = formulario();
    dados.delete("codigo");
    await expect(entrar(dados)).rejects.toThrow(/^\/$/);
    expect(db.usuario.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { usuario: "teste" } }));
    expect(cookie).toHaveBeenCalledOnce();
  });

  it.each([null, { ...conta, ativo: false }, { ...conta, senhaHash: "hash-invalido" }, conta])(
    "usa a mesma mensagem para conta ausente, inativa ou senha incorreta %#", async usuario => {
      db.usuario.findUnique.mockResolvedValue(usuario);
      const dados = formulario();
      dados.set("senha", "incorreta");
      await expect(entrar(dados)).rejects.toThrow("/login?erro=credenciais");
      expect(cookie).not.toHaveBeenCalled();
    },
  );

  it("reserva tentativas por conta e libera a janela após um minuto", () => {
    vi.useFakeTimers();
    const limite = limitarLogin();
    for (let i = 0; i < 8; i++) expect(limite.reservar("a")).toBe(true);
    expect(limite.reservar("a")).toBe(false);
    expect(limite.reservar("b")).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(limite.reservar("a")).toBe(true);
    for (let i = 0; i < 119; i++) expect(limite.reservar("conta-" + i)).toBe(true);
    expect(limite.reservar("nova")).toBe(false);
  });
});

describe("primeiro acesso em produção", () => {
  it.each([undefined, "curto", "y".repeat(64), "z".repeat(64)])(
    "bloqueia código ausente, curto, reutilizado ou inválido %#", async valor => {
      vi.stubEnv("BRISA_CODIGO_INICIAL", valor);
      const dados = formulario();
      if (valor !== "z".repeat(64)) dados.set("codigo", valor ?? "");
      await expect(criarPrimeiroUsuario(dados)).rejects.toThrow("/login?erro=codigo");
      expect(db.usuario.create).not.toHaveBeenCalled();
      expect(cookie).not.toHaveBeenCalled();
    },
  );

  it("confirma a base vazia dentro da transação", async () => {
    db.usuario.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    await expect(criarPrimeiroUsuario(formulario())).rejects.toThrow(/^\/login$/);
    expect(db.usuario.create).not.toHaveBeenCalled();
  });

  it("cria um administrador sem persistir o código de instalação", async () => {
    await expect(criarPrimeiroUsuario(formulario())).rejects.toThrow(/^\/$/);
    expect(db.usuario.create).toHaveBeenCalledWith({ data: {
      perfil: "ADMINISTRADOR", acessoGlobal: true, nome: "Teste", usuario: "teste", senhaHash: expect.any(String),
    } });
    expect(cookie).toHaveBeenCalledOnce();
  });
});
