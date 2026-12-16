"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { acessoAtual, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { salvarDespesa } from "@/lib/despesas/servico";
import { ErroDespesa, LIMITE_RATEIOS, type LinhaRateioEntrada, type PagamentoDespesaEntrada, type TipoDocumentoDespesa } from "@/lib/despesas/tipos";
import { campoLancamento, dataLancamentoValida, valorLancamento } from "@/lib/dominio/lancamento-manual";
import { aposSalvarConta } from "@/lib/interface/retorno-nova-conta";

const ROTA = "/financeiro/contas-a-pagar";

export async function salvarDespesaManual(requestId: string, _estado: { erro?: string }, form: FormData): Promise<{ erro?: string }> {
  await exigirPermissaoAcesso("despesas.editar", { global: true });
  await exigirPermissaoAcesso("despesas.ver", { global: true });
  await exigirPermissaoAcesso("financeiro.ver", { global: true });
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  const acesso = await acessoAtual();
  const total = valorLancamento(campoLancamento(form, "valor"));
  const vencimento = campoLancamento(form, "vencimento");
  if (total === null) return { erro: "Informe um valor maior que zero." };
  if (!dataLancamentoValida(vencimento)) return { erro: "Informe uma data de vencimento válida." };

  const descricao = campoLancamento(form, "descricao");
  const fornecedorNome = campoLancamento(form, "fornecedor");
  const fornecedorPessoaId = campoLancamento(form, "fornecedorPessoaId") || null;
  if (!fornecedorPessoaId && /^(?:\d{11}|\d{14})$/.test(fornecedorNome.replace(/[.\s/-]/g, ""))) {
    return { erro: "Selecione o fornecedor encontrado pelo CPF/CNPJ ou informe o nome dele." };
  }
  const empreendimentoId = campoLancamento(form, "empreendimentoId");
  const rateios: LinhaRateioEntrada[] = [];
  if (empreendimentoId === "RATEIO") {
    const ids = form.getAll("rateioEmpreendimento");
    const valores = form.getAll("rateioValor");
    if (ids.length < 2 || ids.length > LIMITE_RATEIOS || ids.length !== valores.length) {
      return { erro: "Complete o rateio com pelo menos dois empreendimentos." };
    }
    for (const [indice, id] of ids.entries()) {
      const valor = valorLancamento(String(valores[indice]).trim());
      if (typeof id !== "string" || !id.trim() || valor === null) return { erro: "Selecione o empreendimento e informe o valor em cada linha do rateio." };
      rateios.push({ empreendimentoId: id.trim(), descricao, valor });
    }
    if (rateios.reduce((soma, linha) => soma + linha.valor, 0) !== total) return { erro: "A soma do rateio deve ser igual ao valor da despesa." };
  } else if (empreendimentoId) {
    rateios.push({ empreendimentoId, descricao, valor: total });
  }
  const dataPagamento = campoLancamento(form, "dataPagamento");
  const modo = campoLancamento(form, "modoPagamento");
  if (modo && !["ABERTO", "TOTAL"].includes(modo)) return { erro: "Escolha a situação do pagamento." };
  if (modo === "ABERTO" && dataPagamento) return { erro: "Uma conta em aberto não pode ter data de pagamento." };
  if (modo === "TOTAL" && !dataPagamento) return { erro: "Informe a data do pagamento." };
  const tipoDocumento = (campoLancamento(form, "tipoDocumento") || "SEM_DOCUMENTO") as TipoDocumentoDespesa;
  const pagamento: PagamentoDespesaEntrada = dataPagamento ? {
    modo: "REGISTRAR", data: dataPagamento, centroCusto: "BRISA", categoria: "",
    via: campoLancamento(form, "via"), contaBancariaId: campoLancamento(form, "contaBancariaId") || null,
  } : { modo: "MANTER" };
  let resultado;
  try {
    resultado = await salvarDespesa(prisma, {
      requestId,
      fornecedorNome, fornecedorPessoaId,
      fornecedorDocumento: campoLancamento(form, "fornecedorDocumento") || null,
      categoriaCodigo: campoLancamento(form, "categoria"),
      descricao, total, vencimento, competencia: vencimento.slice(0, 7),
      tipoDocumento, numero: campoLancamento(form, "numero"), emissao: campoLancamento(form, "emissao"),
      destinoCusto: empreendimentoId ? "EMPREENDIMENTOS" : "ADMINISTRADORA",
      statusRateio: "CONFERIDO",
      rateios,
      pagamento,
    }, { id: acesso.usuarioId }, true);
  } catch (erro) {
    if (erro instanceof ErroDespesa) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/", "layout");
  const mensagem = resultado.repetido ? "Esta despesa já havia sido salva. Nenhum lançamento foi duplicado."
    : resultado.lancamentoCaixaId ? "Conta paga e saída registrada no caixa." : "Conta a pagar salva em aberto.";
  redirect(aposSalvarConta(ROTA, acesso, vencimento.slice(0, 7), resultado.chave, mensagem));
}
