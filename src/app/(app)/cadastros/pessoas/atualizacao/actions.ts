"use server";

import { revalidatePath } from "next/cache";
import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { exigirAcessoFiscal } from "@/lib/fiscal/acesso";
import { prisma } from "@/lib/db";
import { abrirConvite, decidir, ErroConvite, rotaInterna } from "@/lib/atualizacao-cadastral/convites";
import { despacharConvite } from "@/lib/atualizacao-cadastral/compartilhar";

export async function processarConvite(_: unknown, form: FormData) {
  const { usuarioId } = await exigirPermissaoAcesso("cadastros.editar", {global:true});
  await exigirPermissaoAcesso("cadastros.sensiveis", {global:true});
  await exigirPermissaoAcesso("fiscal.editar", {global:true});
  await exigirAcessoFiscal();
  const campo = (nome:string) => String(form.get(nome) ?? "");
  const acao = campo("acao"), pessoaId = campo("pessoa"), conviteId = campo("id");
  if (acao === "enviar") await exigirPermissaoAcesso("comunicacoes.editar", {global:true});

  let mensagem = "";
  try {
    if (!pessoaId || pessoaId.length > 128) throw new ErroConvite("Escolha o cliente.");
    if (acao === "gerar") {
      await prisma.$transaction(tx => abrirConvite(tx, pessoaId, usuarioId));
      mensagem = "Link pronto para compartilhar.";
    } else {
      if (campo("confirmar") !== "sim") throw new ErroConvite("Confirme esta ação para continuar.");
      if (acao === "enviar") {
        const canal = campo("canal");
        if (canal !== "EMAIL" && canal !== "WHATSAPP") throw new ErroConvite("Canal inválido.");
        mensagem = await despacharConvite(prisma, {pessoaId, conviteId, usuarioId, canal, destinoHash:campo("destinoHash")});
      } else {
        const estado = await prisma.$transaction(tx => decidir(tx, pessoaId, conviteId, campo("versao"), acao, usuarioId));
        mensagem = estado === "APROVADO" ? "Cadastro aprovado para as próximas notas."
          : estado === "RECUSADO" ? "Resposta descartada. O cadastro anterior foi mantido." : "Este link não aceita mais respostas.";
      }
    }
  } catch (e) {
    revalidatePath(rotaInterna);
    return { erro:true, mensagem:e instanceof ErroConvite ? e.message : "Não foi possível confirmar a operação. Atualize a página e confira a situação antes de tentar novamente." };
  }
  revalidatePath(rotaInterna);
  revalidatePath("/cadastros/pessoas/" + encodeURIComponent(pessoaId));
  revalidatePath("/financeiro/notas-fiscais/configuracao");
  return { erro:false, mensagem };
}
