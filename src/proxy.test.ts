import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COOKIE_SESSAO, criarToken } from "./lib/acesso/token-sessao";
import { config, proxy } from "./proxy";

const requisicao = (path: string, method = "GET") =>
  new NextRequest(new URL(path, "https://brisa.invalid"), { method });

afterEach(() => vi.unstubAllEnvs());

describe("triagem local de sessão", () => {
  it("processa o login e as páginas privadas, preservando os arquivos estáticos", () => {
    const aplica = (url: string) => unstable_doesMiddlewareMatch({ url, config, nextConfig: {} });
    expect(aplica("/login")).toBe(true);
    expect(aplica("/financeiro")).toBe(true);
    expect(aplica("/_next/static/arquivo.js")).toBe(false);
    expect(aplica("/favicon.ico")).toBe(false);
  });

  it("aplica a política de segurança ao login e à página autenticada", () => {
    vi.stubEnv("AUTH_SECRET", "t".repeat(64));
    const req = requisicao("/financeiro");
    req.cookies.set(COOKIE_SESSAO, criarToken({ sub: "teste", exp: Date.now() + 60_000, sv: 2 }));
    for (const r of [proxy(requisicao("/login")), proxy(req)]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("content-security-policy")).toContain("nonce-");
      expect(r.headers.get("cache-control")).toContain("no-store");
    }
  });

  it("redireciona para o login sem reenviar o corpo do formulário", () => {
    const r = proxy(requisicao("/financeiro", "POST"));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("https://brisa.invalid/login");
  });

  it("permite somente a página e a resposta pública do convite, sem indexação nem envio de referência", () => {
    for (const req of [
      requisicao("/atualizar-cadastro"), requisicao("/atualizar-cadastro", "HEAD"),
      requisicao("/api/atualizar-cadastro", "POST"),
    ]) {
      const r = proxy(req);
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toContain("no-store");
      expect(r.headers.get("content-security-policy")).toContain("nonce-");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
      expect(r.headers.get("x-robots-tag")).toContain("noindex");
    }
    for (const req of [
      requisicao("/atualizar-cadastro", "POST"), requisicao("/api/atualizar-cadastro"),
      requisicao("/api/atualizar-cadastro/decidir", "POST"), requisicao("/cadastros/pessoas/atualizacao"),
    ]) {
      expect(proxy(req).status).toBe(303);
    }
  });

  it.each([
    ["/api/integracoes/sicoob/sincronizar", "POST", 200],
    ["/api/integracoes/sicoob/webhook/teste", "POST", 200],
    ["/api/integracoes/sicoob/webhook/teste", "GET", 303],
    ["/api/integracoes/whatsapp/webhook", "GET", 200],
    ["/api/integracoes/whatsapp/webhook", "POST", 200],
  ] as const)("reserva a autenticação própria de %s (%s) aos métodos previstos", (path, metodo, esperado) => {
    expect(proxy(requisicao(path, metodo)).status).toBe(esperado);
  });
});
