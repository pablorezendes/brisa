import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { respostaComPolitica } from "./cabecalhos";
import config from "../../../next.config";

it("emite uma política por resposta e não reutiliza a política do cliente", () => {
  const request = new NextRequest("https://brisa.test/login", {
    headers: { "x-nonce": "anterior", "content-security-policy": "default-src *" },
  });
  const { headers } = respostaComPolitica(request);
  const politica = headers.get("content-security-policy")!;
  const nonce = headers.get("x-middleware-request-x-nonce");
  expect(nonce).toMatch(/^[a-f0-9]{32}$/);
  expect(politica).toBe(headers.get("x-middleware-request-content-security-policy"));
  expect(politica).toContain(`'nonce-${nonce}'`);
  expect(politica).not.toBe(respostaComPolitica(request).headers.get("content-security-policy"));
  expect(politica.match(/script-src [^;]+/)?.[0]).not.toMatch(/unsafe-inline|unsafe-eval/);
  for (const regra of ["frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'", "object-src 'none'"]) {
    expect(politica).toContain(regra);
  }
  expect(headers.get("cache-control")).toContain("no-store");
});

it("aplica os cabeçalhos também às respostas fora do proxy", async () => {
  expect(config.poweredByHeader).toBe(false);
  const [todos] = await config.headers!();
  expect(todos.source).toBe("/:path*");
  expect(todos.headers).toEqual(expect.arrayContaining([
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "same-origin" },
  ]));
});
