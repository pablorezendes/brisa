import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_SESSAO, verificarToken } from "@/lib/acesso/token-sessao";
import { respostaComPolitica } from "@/lib/seguranca/cabecalhos";

// Callbacks externos autenticam diretamente nos respectivos handlers.
function integracaoExterna(caminho: string, metodo: string) {
  if (caminho === "/api/integracoes/whatsapp/webhook") return metodo === "GET" || metodo === "POST";
  return metodo === "POST" && (
    caminho === "/api/integracoes/sicoob/sincronizar" ||
    /^\/api\/integracoes\/sicoob\/webhook\/[^/]+$/.test(caminho)
  );
}

export function proxy(request: NextRequest) {
  const caminho = request.nextUrl.pathname;
  if ((caminho === "/atualizar-cadastro" && ["GET", "HEAD"].includes(request.method)) ||
      (caminho === "/api/atualizar-cadastro" && request.method === "POST")) {
    const resposta = respostaComPolitica(request);
    resposta.headers.set("Referrer-Policy", "no-referrer");
    resposta.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return resposta;
  }
  if (integracaoExterna(caminho, request.method)) return NextResponse.next();

  // O proxy faz a triagem. Estado da conta, revogação e permissões devem ser
  // confirmados com o banco no servidor antes de ler ou gravar dados.
  if (caminho === "/login" || verificarToken(request.cookies.get(COOKIE_SESSAO)?.value)) {
    return respostaComPolitica(request);
  }

  const resposta = NextResponse.redirect(new URL("/login", request.url), 303);
  resposta.headers.set("Cache-Control", "private, no-store");
  return resposta;
}

export const config = {
  matcher: ["/((?!_next/static/|_next/image$|favicon\\.ico$|(?:file|globe|lab-graficos|next|vercel|window)\\.svg$).*)"],
};
