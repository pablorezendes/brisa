import { createHmac, timingSafeEqual } from "node:crypto";

// O proxy e as ações usam o mesmo verificador, sem importar Prisma no proxy.
export const COOKIE_SESSAO = "brisa_sessao";
export const DIA_SEGUNDOS = 86_400;
export const DIAS_LEMBRAR = 30;

export type TokenSessao = {
  sub: string;
  exp: number;
  sv?: number; // Sessões anteriores ao RBAC têm versão zero.
};

function chaveConfigurada() {
  const chave = process.env.AUTH_SECRET;
  return chave && chave.trim().length >= 32 ? chave : null;
}

export function segredo(): string {
  const chave = chaveConfigurada();
  if (!chave) throw new Error("Configure AUTH_SECRET com pelo menos 32 caracteres.");
  return chave;
}

function assinar(corpo: string, chave: string) {
  return createHmac("sha256", chave).update(corpo).digest("base64url");
}

export function criarToken({ sub, exp, sv }: TokenSessao & { nome?: string }): string {
  // Nome e permissões vêm sempre do banco. O cookie não precisa carregá-los.
  const corpo = Buffer.from(JSON.stringify({ sub, exp, sv })).toString("base64url");
  return `${corpo}.${assinar(corpo, segredo())}`;
}

export function verificarToken(token: string | undefined): TokenSessao | null {
  if (!token || token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const chave = chaveConfigurada();
  if (!chave) return null;
  const [corpo, assinatura] = token.split(".");
  const esperada = Buffer.from(assinar(corpo, chave));
  const recebida = Buffer.from(assinatura);
  if (recebida.length !== esperada.length || !timingSafeEqual(esperada, recebida)) return null;
  try {
    const { sub, exp, sv } = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8"));
    const agora = Date.now();
    if (typeof sub !== "string" || !sub.trim() || sub.length > 128 ||
        !Number.isSafeInteger(exp) || exp <= agora || exp > agora + DIAS_LEMBRAR * DIA_SEGUNDOS * 1000 ||
        (sv !== undefined && (!Number.isSafeInteger(sv) || sv < 0))) return null;
    return { sub, exp, sv };
  } catch {
    return null;
  }
}
