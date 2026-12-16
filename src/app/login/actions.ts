"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { codigoInicialValido, limitarLogin } from "@/lib/acesso/protecao-login";
import {
  abrirSessao,
  gerarHashSenha,
  segredo,
  verificarSenha,
} from "@/lib/auth";

const limite = limitarLogin();

function campo(dados: FormData, nome: string, maximo: number) {
  const valor = dados.get(nome);
  return typeof valor === "string" && valor.length <= maximo ? valor : "";
}

export async function entrar(formData: FormData): Promise<void> {
  const usuario = campo(formData, "usuario", 256).trim().toLowerCase();
  const senha = campo(formData, "senha", 1024);
  const lembrar = formData.get("lembrar") === "on";

  if (!usuario || !senha) redirect("/login?erro=vazio");
  const chave = `login:${usuario}`;
  if (!limite.reservar(chave)) redirect("/login?erro=aguarde");

  const conta = await prisma.usuario.findUnique({
    where: { usuario },
    select: { id: true, nome: true, ativo: true, senhaHash: true, sessaoVersao: true },
  });
  const confere = await verificarSenha(senha, conta?.senhaHash);
  if (!conta?.ativo || !confere) {
    redirect("/login?erro=credenciais");
  }

  await abrirSessao({ id: conta.id, nome: conta.nome, sessaoVersao: conta.sessaoVersao }, lembrar);
  limite.sucesso(chave);
  redirect("/");
}

/** Só funciona enquanto NÃO existe nenhum usuário (primeiro acesso). */
export async function criarPrimeiroUsuario(formData: FormData): Promise<void> {
  if (!limite.reservar("primeiro-acesso")) redirect("/login?erro=aguarde");
  const total = await prisma.usuario.count();
  if (total > 0) redirect("/login");

  if (!codigoInicialValido(campo(formData, "codigo", 256))) redirect("/login?erro=codigo");
  const nome = campo(formData, "nome", 100).trim();
  const usuario = campo(formData, "usuario", 80).trim().toLowerCase();
  const senha = campo(formData, "senha", 128);
  const confirma = campo(formData, "confirma", 128);

  if (nome.length < 2 || usuario.length < 3) redirect("/login?erro=cadastro");
  if (senha.trim().length < 12) redirect("/login?erro=senha_curta");
  if (senha !== confirma) redirect("/login?erro=senhas_diferentes");

  // Não criar o primeiro administrador se o servidor não puder emitir sessões.
  segredo();
  const senhaHash = gerarHashSenha(senha);
  const conta = await prisma.$transaction(async tx => {
    if (await tx.usuario.count()) return null;
    return tx.usuario.create({ data: { nome, usuario, senhaHash, perfil: "ADMINISTRADOR", acessoGlobal: true } });
  });
  if (!conta) redirect("/login");

  await abrirSessao({ id: conta.id, nome: conta.nome, sessaoVersao: conta.sessaoVersao }, false);
  redirect("/");
}
