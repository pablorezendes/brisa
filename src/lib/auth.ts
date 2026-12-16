import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { prisma } from "./db";
import {
  COOKIE_SESSAO, criarToken, DIA_SEGUNDOS, DIAS_LEMBRAR, verificarToken, type TokenSessao,
} from "./acesso/token-sessao";

export { COOKIE_SESSAO, criarToken, segredo, verificarToken } from "./acesso/token-sessao";

export type SessaoPayload = TokenSessao & { nome: string };

export function gerarHashSenha(senha: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(senha, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export async function verificarSenha(senha: string, senhaHash?: string): Promise<boolean> {
  // Mesmo trabalho para usuários sem cadastro ou com hash inválido. A derivação
  // assíncrona mantém a interface responsiva durante o processamento no servidor.
  const partes = senhaHash?.match(/^([a-f0-9]{32}):([a-f0-9]{128})$/i);
  const salt = partes?.[1] ?? "0".repeat(32);
  const esperado = partes ? Buffer.from(partes[2], "hex") : Buffer.alloc(64);
  const calculado = await new Promise<Buffer>((resolve, reject) => {
    scrypt(senha, salt, 64, (erro, hash) => erro ? reject(erro) : resolve(hash));
  });
  return timingSafeEqual(calculado, esperado) && !!partes;
}

function protecaoCookie() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };
}

export const sessaoAtual = cache(async (): Promise<SessaoPayload | null> => {
  const jar = await cookies();
  const sessao = verificarToken(jar.get(COOKIE_SESSAO)?.value);
  if (!sessao) return null;
  const usuario = await prisma.usuario.findUnique({ where: { id: sessao.sub }, select: { ativo: true, sessaoVersao: true, nome: true } });
  if (!usuario?.ativo || (sessao.sv ?? 0) !== usuario.sessaoVersao) return null;
  return { ...sessao, nome: usuario.nome };
});

/** Guarda de página/layout: redireciona para /login sem sessão válida. */
export async function exigirSessao(): Promise<SessaoPayload> {
  const sessao = await sessaoAtual();
  if (!sessao) redirect("/login");
  return sessao;
}

export async function abrirSessao(
  usuario: { id: string; nome: string; sessaoVersao: number },
  lembrar: boolean
): Promise<void> {
  const dias = lembrar ? DIAS_LEMBRAR : 1;
  const exp = Date.now() + dias * DIA_SEGUNDOS * 1000;
  const atual = await prisma.usuario.findUnique({ where: { id: usuario.id }, select: { ativo: true, sessaoVersao: true } });
  // A versão vem do mesmo registro cuja senha foi validada. Não elevar uma
  // autenticação antiga para a nova versão após um reset concorrente.
  if (!atual?.ativo || atual.sessaoVersao !== usuario.sessaoVersao) redirect("/login?erro=credenciais");
  const token = criarToken({ sub: usuario.id, exp, sv: atual.sessaoVersao });
  const jar = await cookies();
  jar.set(COOKIE_SESSAO, token, {
    ...protecaoCookie(),
    ...(lembrar ? { maxAge: dias * DIA_SEGUNDOS } : {}),
  });
}

export async function encerrarSessao(): Promise<void> {
  const jar = await cookies();
  const sessao = verificarToken(jar.get(COOKIE_SESSAO)?.value);
  jar.set(COOKIE_SESSAO, "", { ...protecaoCookie(), maxAge: 0 });
  if (!sessao) return;
  // Revoga todos os dispositivos do usuário. Uma requisição antiga não pode
  // revogar uma sessão aberta após outro logout ou uma redefinição de senha.
  await prisma.usuario.updateMany({
    where: { id: sessao.sub, sessaoVersao: sessao.sv ?? 0 },
    data: { sessaoVersao: { increment: 1 } },
  });
}
