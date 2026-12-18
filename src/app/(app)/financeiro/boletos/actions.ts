"use server";

import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissaoFinanceira } from "@/lib/autorizacao";
import { ErroApiSicoob, obterEstadoConfiguracaoSicoob } from "@/lib/integracoes/sicoob";
import { prisma } from "@/lib/db";
import { filaBoletosAluguel } from "@/lib/consultas/boletos-aluguel";
import {
  emitirBoletoSicoob,
  ErroOperacaoBoleto,
  liberarEmissaoInconclusivaSicoob,
  registrarWebhookDaConta,
  sincronizarBoletoSicoob,
  sincronizarCarteiraSicoob,
  vincularEmissaoInconclusivaSicoob,
} from "@/lib/servicos/boletos-sicoob";

const RE_ID = /^[0-9a-f-]{20,64}$/i;
const RE_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

function campo(formData: FormData, nome: string): string {
  const valor = formData.get(nome);
  return typeof valor === "string" ? valor.trim() : "";
}

function mensagemSegura(erro: unknown): string {
  if (erro instanceof ErroOperacaoBoleto || erro instanceof ErroApiSicoob) {
    return erro.message.slice(0, 260);
  }
  return "A operação bancária não pôde ser concluída. Consulte a conciliação.";
}

function voltar(
  mes: string,
  aviso: { ok?: string; erro?: string; boleto?: string },
): never {
  const params = new URLSearchParams();
  if (RE_MES.test(mes)) params.set("mes", mes);
  if (aviso.ok) params.set("ok", aviso.ok);
  if (aviso.erro) params.set("erro", aviso.erro);
  if (aviso.boleto) params.set("boleto", aviso.boleto);
  redirect(`/financeiro/boletos?${params.toString()}`);
}

function revalidarFinanceiro() {
  revalidatePath("/financeiro");
  revalidatePath("/financeiro/boletos");
  revalidatePath("/financeiro/contas-bancarias");
  revalidatePath("/integracoes/sicoob");
  revalidatePath("/financeiro/conciliacao");
  revalidatePath("/recebimentos");
  revalidatePath("/executivo");
  revalidatePath("/paineis/cobranca");
}

export async function emitirBoleto(revisao: { id: string; mes: string; versao: string } | FormData, formData?: FormData): Promise<void> {
  await exigirPermissaoAcesso("boletos.emitir", { global: true });
  const sessao = await exigirPermissaoFinanceira("EMITIR_BOLETOS");
  if (revisao instanceof FormData || process.env.SICOOB_BOLETOS_ALUGUEL !== "1")
    voltar(revisao instanceof FormData ? campo(revisao, "mes") : revisao.mes,
      { erro: "Emita as cobranças no Widesys e atualize a captura financeira do Brisa." });
  const { mes, id, versao } = revisao;
  if (!RE_MES.test(mes) || !RE_ID.test(id) || !formData || campo(formData, "confirmar") !== "sim")
    voltar(mes, { erro: "Confira o lançamento e confirme a emissão de um boleto." });
  // Não aceite conta, vencimento, pagador ou valor fornecidos pelo formulário.
  const fila = await filaBoletosAluguel(prisma, mes, obterEstadoConfiguracaoSicoob());
  const item = fila.itens.find(i => i.id === id && i.versao === versao);
  if (!fila.conta || !item || item.bloqueio)
    voltar(mes, { erro: "A cobrança ou o convênio mudou. Confira a fila atual antes de emitir." });
  let resultado;
  try {
    resultado = await emitirBoletoSicoob({ recebimentoId: item.id, contaBancariaId: fila.conta.id,
      dataVencimento: item.vencimento, usuarioId: sessao.sub });
  } catch (erro) {
    revalidarFinanceiro();
    voltar(mes, { erro: mensagemSegura(erro) });
  }
  revalidarFinanceiro();
  voltar(mes, { boleto: resultado.boleto.id, ok: resultado.reutilizado
    ? "Este boleto já estava registrado ou em processamento. Confira os detalhes."
    : "Boleto registrado no Sicoob. A baixa depende da liquidação bancária." });
}

export async function sincronizarBoleto(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("boletos.sincronizar", { global: true });
  await exigirPermissaoFinanceira("SINCRONIZAR_BOLETOS");
  const boletoId = campo(formData, "boletoId");
  const mes = campo(formData, "mes");
  if (!RE_ID.test(boletoId)) voltar(mes, { erro: "Boleto inválido." });
  let boleto;
  try {
    boleto = await sincronizarBoletoSicoob(boletoId);
  } catch (erro) {
    revalidarFinanceiro();
    voltar(mes, { erro: mensagemSegura(erro), boleto: boletoId });
  }
  revalidarFinanceiro();
  voltar(mes, {
    ok:
      boleto.status === "LIQUIDADO"
        ? "Liquidação consultada; veja o resultado da conciliação."
        : "Situação atualizada diretamente no Sicoob.",
    boleto: boleto.id,
  });
}

export async function sincronizarTodosBoletos(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("boletos.sincronizar", { global: true });
  const sessao = await exigirPermissaoFinanceira("SINCRONIZAR_BOLETOS");
  const mes = campo(formData, "mes");
  let resultado;
  try {
    resultado = await sincronizarCarteiraSicoob(12, sessao.sub);
  } catch (erro) {
    revalidarFinanceiro();
    voltar(mes, { erro: mensagemSegura(erro) });
  }
  revalidarFinanceiro();
  voltar(mes, {
    ok:
      resultado.boletos.consultados === 0 && resultado.liquidacoes.solicitadas === 0
        ? "Carteira conferida; não havia novos títulos nem retorno para solicitar."
        : `${resultado.boletos.consultados} título(s) consultado(s); ${resultado.liquidacoes.processadas} liquidação(ões) confirmada(s); ${resultado.boletos.erros + resultado.liquidacoes.erros} item(ns) exigem atenção.`,
  });
}

export async function liberarEmissaoInconclusiva(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("pagamentos.conciliar", { global: true });
  const sessao = await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  const boletoId = campo(formData, "boletoId");
  const mes = campo(formData, "mes");
  if (!RE_ID.test(boletoId)) voltar(mes, { erro: "Boleto inválido." });
  if (campo(formData, "confirmacao") !== "on") {
    voltar(mes, {
      erro: "Confirme que o título foi procurado no Sicoob e não existe antes de liberar.",
      boleto: boletoId,
    });
  }
  try {
    await liberarEmissaoInconclusivaSicoob(boletoId, sessao.sub);
  } catch (erro) {
    revalidarFinanceiro();
    voltar(mes, { erro: mensagemSegura(erro), boleto: boletoId });
  }
  revalidarFinanceiro();
  voltar(mes, {
    ok: "Reserva liberada com auditoria. O lançamento pode receber uma nova emissão.",
    boleto: boletoId,
  });
}

export async function vincularEmissaoInconclusiva(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("pagamentos.conciliar", { global: true });
  const sessao = await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  const boletoId = campo(formData, "boletoId");
  const nossoNumero = campo(formData, "nossoNumero");
  const mes = campo(formData, "mes");
  if (!RE_ID.test(boletoId)) voltar(mes, { erro: "Boleto inválido." });
  if (!/^\d{1,30}$/.test(nossoNumero)) {
    voltar(mes, { erro: "Informe o nosso número com apenas dígitos.", boleto: boletoId });
  }
  try {
    await vincularEmissaoInconclusivaSicoob(
      boletoId,
      nossoNumero,
      sessao.sub,
    );
  } catch (erro) {
    revalidarFinanceiro();
    voltar(mes, { erro: mensagemSegura(erro), boleto: boletoId });
  }
  revalidarFinanceiro();
  voltar(mes, {
    ok: "Título localizado no Sicoob, conferido e vinculado ao lançamento.",
    boleto: boletoId,
  });
}

export async function registrarWebhook(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("boletos.configurar", { global: true });
  await exigirPermissaoAcesso("integracoes.gerenciar", { global: true });
  const sessao = await exigirPermissaoFinanceira("GERENCIAR_CONTAS");
  const contaId = campo(formData, "contaBancariaId");
  const retorno = campo(formData, "retorno") === "/integracoes/sicoob"
    ? "/integracoes/sicoob"
    : "/financeiro/contas-bancarias";
  if (!RE_ID.test(contaId)) redirect(`${retorno}?erro=Conta+banc%C3%A1ria+inv%C3%A1lida.`);
  try {
    await registrarWebhookDaConta(contaId, sessao.sub);
  } catch (erro) {
    redirect(`${retorno}?erro=${encodeURIComponent(mensagemSegura(erro))}`);
  }
  revalidarFinanceiro();
  redirect(`${retorno}?ok=Webhook+cadastrado.+Aguarde+a+valida%C3%A7%C3%A3o+do+Sicoob.`);
}
