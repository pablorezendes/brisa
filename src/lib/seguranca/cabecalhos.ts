import { NextResponse, type NextRequest } from "next/server";

// O Next lê a política da requisição para assinar os scripts da própria página.
// O navegador precisa receber a mesma política. Nunca reutilizar um nonce do cliente.
export function respostaComPolitica(request: NextRequest) {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const dev = process.env.NODE_ENV === "development";
  const politica = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    // Recharts e os componentes do painel usam estilos dinâmicos.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    dev ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", politica);
  headers.set("x-nonce", nonce);
  const resposta = NextResponse.next({ request: { headers } });
  resposta.headers.set("Content-Security-Policy", politica);
  resposta.headers.set("Cache-Control", "private, no-store");
  return resposta;
}
