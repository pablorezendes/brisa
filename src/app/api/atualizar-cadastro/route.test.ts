import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { indisponivel, responder } from "@/lib/atualizacao-cadastral/convites";
import { prisma } from "@/lib/db";
import { POST } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/atualizacao-cadastral/convites", async (importar) => ({
  ...await importar<typeof import("@/lib/atualizacao-cadastral/convites")>(),
  responder: vi.fn(),
}));

const origem = "https://brisa.tescod.com";
const token = "a".repeat(41) + "-_";
const verificacao = { token, acao: "verificar" };
const dados = { email: "teste@example.org", nome: "Pessoa de Exemplo", confirmar: true };
const servico = vi.mocked(responder);

function requisicao(corpo: BodyInit, extras: Record<string, string> = {}) {
  return new Request(origem + "/api/atualizar-cadastro", {
    method: "POST", body: corpo, duplex: "half",
    headers: { origin: origem, "content-type": "application/json; charset=utf-8", ...extras },
  } as RequestInit);
}

function privado(r: Response) {
  expect(r.headers.get("cache-control")).toBe("private, no-store");
  expect(r.headers.get("x-robots-tag")).toContain("noindex");
  expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  expect(r.headers.get("content-type")).toContain("application/json");
}

beforeEach(() => {
  vi.stubEnv("APP_PUBLIC_URL", origem);
  servico.mockReset().mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("resposta pública ao convite", () => {
  it("verifica sem enviar dados ao serviço e aceita o envio confirmado no mesmo endereço", async () => {
    const ver = await POST(requisicao(JSON.stringify({ ...verificacao, dados })));
    expect(servico).toHaveBeenCalledWith(prisma, token, "verificar", undefined);
    const envio = await POST(requisicao(JSON.stringify({ acao: "enviar", token, dados }), { "sec-fetch-site": "same-origin" }));
    expect(servico).toHaveBeenLastCalledWith(prisma, token, "enviar", dados);
    for (const r of [ver, envio]) {
      privado(r);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true });
    }
  });

  it("preserva os avisos de validação sem repetir os valores pessoais", async () => {
    const erro = { ok: false as const, erro: "Confira os campos indicados.", campos: { cidade: "Confira o município." } };
    servico.mockResolvedValue(erro);
    const r = await POST(requisicao(JSON.stringify({ acao: "enviar", token, dados })));
    privado(r);
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual(erro);
  });

  it("trata token malformado, inválido ou usado com o mesmo aviso", async () => {
    servico.mockResolvedValue(indisponivel);
    for (const t of [null, [token], "a".repeat(42), "a".repeat(44), "b".repeat(42) + "+", token]) {
      const r = await POST(requisicao(JSON.stringify({ ...verificacao, token: t })));
      privado(r);
      expect(r.status).toBe(410);
      expect(await r.json()).toEqual(indisponivel);
    }
    expect(servico).toHaveBeenCalledTimes(1);
  });

  it("exige a origem pública, inclusive sem cookies, e bloqueia requisições de outros sites", async () => {
    const corpo = JSON.stringify(verificacao);
    const semOrigem = requisicao(corpo);
    semOrigem.headers.delete("origin");
    for (const req of [
      semOrigem,
      requisicao(corpo, { origin: "null" }),
      requisicao(corpo, { origin: origem + ".invalid", host: "brisa.tescod.com.invalid" }),
      requisicao(corpo, { "sec-fetch-site": "same-site" }),
      requisicao(corpo, { "sec-fetch-site": "cross-site" }),
    ]) {
      const r = await POST(req);
      privado(r);
      expect(r.status).toBe(403);
    }
    expect(servico).not.toHaveBeenCalled();
  });

  it("rejeita tipos, codificações, formatos e ações inesperados antes da consulta", async () => {
    const texto = requisicao(JSON.stringify(verificacao), { "content-type": "text/plain" });
    expect((await POST(texto)).status).toBe(415);
    for (const bruto of ["{", "null", "[]", JSON.stringify({ token, acao: "aprovar" }), new Uint8Array([0xff])]) {
      expect((await POST(requisicao(bruto))).status).toBe(400);
    }
    expect(servico).not.toHaveBeenCalled();
  });

  it("limita os bytes declarados e os realmente lidos, mesmo em partes e com comprimento incorreto", async () => {
    const parte = new TextEncoder().encode("á".repeat(4200));
    const cancelar = vi.fn();
    const fluxo = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(parte); c.enqueue(parte); },
      cancel: cancelar,
    });
    const longo = requisicao(JSON.stringify(verificacao), { "content-length": "16385" });
    expect((await POST(longo)).status).toBe(413);
    expect((await POST(requisicao(fluxo, { "content-length": "50" }))).status).toBe(413);
    expect(cancelar).toHaveBeenCalledOnce();
    expect(servico).not.toHaveBeenCalled();
  });

  it("limita verificar e enviar no mesmo convite sem bloquear outro, e libera após um minuto", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const distinto = "x".repeat(43);
    const consultar = () => POST(requisicao(JSON.stringify({ ...verificacao, token: distinto })));
    for (let i = 0; i < 20; i++) expect((await consultar()).status).toBe(200);
    const r = await POST(requisicao(JSON.stringify({ token: distinto, acao: "enviar", dados })));
    privado(r);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(servico).toHaveBeenCalledTimes(20);
    expect((await POST(requisicao(JSON.stringify(verificacao)))).status).toBe(200);
    vi.setSystemTime(Date.now() + 60_000);
    expect((await consultar()).status).toBe(200);
  });

  it("omite dados e falhas internas quando a consulta não termina", async () => {
    servico.mockRejectedValue(new Error(token + dados.email));
    const r = await POST(requisicao(JSON.stringify(verificacao)));
    privado(r);
    expect(r.status).toBe(503);
    const resultado = await r.json();
    expect(resultado.ok).toBe(false);
    expect(JSON.stringify(resultado)).not.toContain(dados.email);
    expect(JSON.stringify(resultado)).not.toContain(token);
  });
});
