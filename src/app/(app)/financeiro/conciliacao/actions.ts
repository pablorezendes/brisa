"use server";

import { acessoAtual, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { ErroOfx, LIMITE_OFX } from "@/lib/ofx/parser";
import { decidirOfx, importarOfx, podeConciliarOfx } from "@/lib/ofx/servico";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissaoFinanceira } from "@/lib/autorizacao";
import { ErroApiSicoob } from "@/lib/integracoes/sicoob";
import {
  ErroOperacaoBoleto,
  ignorarLiquidacaoExternaSicoob,
  reprocessarConciliacaoSicoob,
} from "@/lib/servicos/boletos-sicoob";

const RE_ID = /^[0-9a-f-]{20,64}$/i;

function voltar(aviso: { ok?: string; erro?: string }): never {
  const params = new URLSearchParams({ aba: "boletos" });
  if (aviso.ok) params.set("ok", aviso.ok);
  if (aviso.erro) params.set("erro", aviso.erro);
  redirect(`/financeiro/conciliacao?${params.toString()}`);
}

const rota = "/financeiro/conciliacao";
const texto = (form: FormData, chave: string) => String(form.get(chave) ?? "").trim().slice(0, 128);
const erroOfx = (e: unknown) => e instanceof ErroOfx ? e.message
  : "Não foi possível concluir. Atualize a página e confira se a linha já foi conciliada.";

async function acessoExtrato() {
  await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  const acesso = await acessoAtual();
  if (!podeConciliarOfx(acesso)) redirect(rota);
  return acesso;
}

export async function enviarOfx(form: FormData) {
  await exigirPermissaoAcesso("pagamentos.conciliar", { global: true });
  const acesso = await acessoExtrato();
  const params = new URLSearchParams({ aba: "extrato" });
  try {
    const arquivo = form.get("arquivo");
    if (!arquivo || typeof arquivo === "string" || !/\.ofx$/i.test(arquivo.name) || !arquivo.size || arquivo.size > LIMITE_OFX)
      throw new ErroOfx("Escolha um arquivo .ofx de até 800 KB.");
    const resumo = await importarOfx(prisma, acesso, texto(form, "contaId"), new Uint8Array(await arquivo.arrayBuffer()));
    params.set("extrato", resumo.id);
    params.set("ok", resumo.repetido ? "Este extrato já foi importado. Os vínculos foram preservados."
      : `Extrato importado. Novas transações: ${resumo.novas}. Já importadas: ${resumo.existentes}. O caixa permanece igual.`);
    revalidatePath(rota);
  } catch (e) { params.set("erro", erroOfx(e)); }
  redirect(rota + "?" + params);
}

export async function confirmarOfx(form: FormData) {
  await exigirPermissaoAcesso("pagamentos.conciliar", { global: true });
  const acesso = await acessoExtrato();
  const extratoId = texto(form, "extrato");
  const params = new URLSearchParams({ aba: "extrato", extrato: extratoId,
    filtro: texto(form, "filtro"), pagina: texto(form, "pagina") });
  try {
    const acao = texto(form, "acao");
    if ((acao !== "CONCILIAR" && acao !== "DESFAZER") || !/^\d+$/.test(texto(form, "versao"))) throw new ErroOfx("Confirme a operação.");
    await decidirOfx(prisma, acesso, {
      acao, extratoId, linhaId: texto(form, "linha"), versao: Number(form.get("versao")),
      assinatura: texto(form, "assinatura"), confirmarConta: form.get("confirmarConta") === "on",
    });
    params.set("ok", acao === "CONCILIAR" ? "Transação conciliada. O lançamento original foi mantido." : "Vínculo desfeito. O lançamento continua no caixa.");
    revalidatePath(rota);
  } catch (e) { params.set("erro", erroOfx(e)); }
  redirect(rota + "?" + params);
}

export async function reprocessarConciliacao(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("pagamentos.conciliar", { global: true });
  const sessao = await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  const bruto = formData.get("pagamentoId");
  const pagamentoId = typeof bruto === "string" ? bruto.trim() : "";
  if (!RE_ID.test(pagamentoId)) voltar({ erro: "Pagamento inválido." });
  let estado: "PROCESSADO" | "ERRO";
  try {
    estado = await reprocessarConciliacaoSicoob(pagamentoId, sessao.sub);
  } catch (erro) {
    voltar({
      erro:
        erro instanceof ErroOperacaoBoleto || erro instanceof ErroApiSicoob
          ? erro.message.slice(0, 240)
          : "Não foi possível reprocessar a conciliação.",
    });
  }
  revalidatePath("/financeiro/conciliacao");
  revalidatePath("/financeiro/boletos");
  revalidatePath("/recebimentos");
  voltar({
    ok:
      estado === "PROCESSADO"
        ? "Liquidação reavaliada e conciliação atualizada."
        : "Liquidação reavaliada; a divergência ainda exige correção.",
  });
}

export async function ignorarLiquidacaoExterna(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("pagamentos.conciliar", { global: true });
  const sessao = await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  const bruto = formData.get("eventoId");
  const eventoId = typeof bruto === "string" ? bruto.trim() : "";
  if (!RE_ID.test(eventoId)) voltar({ erro: "Evento bancário inválido." });
  if (formData.get("confirmacao") !== "on") {
    voltar({ erro: "Confirme que a liquidação pertence a um título externo ao Brisa." });
  }
  try {
    await ignorarLiquidacaoExternaSicoob(eventoId, sessao.sub);
  } catch (erro) {
    voltar({
      erro:
        erro instanceof ErroOperacaoBoleto || erro instanceof ErroApiSicoob
          ? erro.message.slice(0, 240)
          : "Não foi possível ignorar a liquidação externa.",
    });
  }
  revalidatePath("/financeiro/conciliacao");
  voltar({
    ok: "Liquidação externa ignorada com auditoria; a janela poderá avançar na próxima sincronização.",
  });
}
