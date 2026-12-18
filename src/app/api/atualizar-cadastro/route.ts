import { hash, indisponivel, origemPublica, responder } from "@/lib/atualizacao-cadastral/convites";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiteBytes = 16 * 1024;
const invalido = { ok: false, erro: "Solicitação inválida." };

function resposta(dados: unknown, status: number) {
  return Response.json(dados, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "no-referrer",
      ...(status === 429 ? { "Retry-After": "60" } : {}),
    },
  });
}

// Limite por processo. A memória mantém somente hashes e contadores, nunca os links.
const tentativas = new Map<string, { ate: number; usos: number }>();

function permitir(token: string) {
  const chave = hash(token);
  const agora = Date.now();
  const atual = tentativas.get(chave);
  if (atual && atual.ate > agora) return ++atual.usos <= 20;
  tentativas.delete(chave);
  if (tentativas.size >= 4096) {
    const primeiro = tentativas.keys().next();
    if (!primeiro.done) tentativas.delete(primeiro.value);
  }
  tentativas.set(chave, { ate: agora + 60_000, usos: 1 });
  return true;
}

async function lerCorpo(request: Request): Promise<unknown> {
  const anunciado = request.headers.get("content-length");
  if (anunciado !== null && !/^\d+$/.test(anunciado)) return null;
  if (Number(anunciado) > limiteBytes) throw new RangeError();
  const leitor = request.body?.getReader();
  if (!leitor) return null;
  try {
    const bytes = new Uint8Array(limiteBytes);
    let total = 0;
    for (;;) {
      const trecho = await leitor.read();
      if (trecho.done) break;
      if (total + trecho.value.byteLength > limiteBytes) {
        void leitor.cancel().catch(() => {});
        throw new RangeError();
      }
      bytes.set(trecho.value, total);
      total += trecho.value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, total)));
  } finally {
    leitor.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    const site = request.headers.get("sec-fetch-site");
    if (request.headers.get("origin") !== origemPublica() || (site !== null && site !== "same-origin")) {
      return resposta(invalido, 403);
    }
    const tipo = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (tipo !== "application/json") return resposta(invalido, 415);

    let corpo: unknown;
    try {
      corpo = await lerCorpo(request);
    } catch (erro) {
      return resposta(invalido, erro instanceof RangeError ? 413 : 400);
    }
    if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return resposta(invalido, 400);
    const { acao, token, dados } = corpo as Record<string, unknown>;
    if (acao !== "verificar" && acao !== "enviar") return resposta(invalido, 400);
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return resposta(indisponivel, 410);
    if (!permitir(token)) {
      return resposta({ ok: false, erro: "Muitas tentativas. Aguarde um minuto e tente novamente." }, 429);
    }

    const resultado = await responder(prisma, token, acao, acao === "enviar" ? dados : undefined);
    if (resultado.ok) return resposta({ ok: true }, 200);
    if ("campos" in resultado) {
      return resposta({ ok: false, erro: resultado.erro, campos: resultado.campos }, 422);
    }
    return resposta(indisponivel, 410);
  } catch {
    return resposta({ ok: false, erro: "Serviço indisponível. Tente novamente em instantes." }, 503);
  }
}
