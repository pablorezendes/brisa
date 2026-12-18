"use server";

import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { acessoAtual, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { exigirPermissaoFinanceira } from "@/lib/autorizacao";
import { prisma } from "@/lib/db";
import { RE_MES, taxaComissaoParaMes } from "@/lib/consultas/locacao";
import { recursoEstaAtivo } from "@/lib/governanca/filtros";
import { campoLancamento, dataLancamentoValida, idLancamentoValido, valorLancamento } from "@/lib/dominio/lancamento-manual";
import { validarRetornoFinanceiro } from "@/lib/interface/contexto-financeiro";
import { aposSalvarConta } from "@/lib/interface/retorno-nova-conta";
import { contemComissaoRestrita } from "@/lib/despesas/sigilo";
import { normalizar } from "@/lib/dominio/normalizacao";
import { buscarContratoWidesysParaRecebimento } from "@/lib/consultas/contratos-para-recebimento";
import { hojeISO } from "@/lib/dominio/periodo";
import { registrarEventoDeAluguel } from "@/lib/fiscal/eventos-aluguel";
import { ehAluguelImportado } from "@/lib/fiscal/dados-aluguel";

const VIAS = new Set(["PIX", "BOLETO", "DINHEIRO", "TRANSFERENCIA"]);

// A criação pode trazer uma baixa integral. A regra fiscal escolhe o gatilho
// aplicável à mesma cobrança, sem chamar prefeitura ou e-mail na transação.
async function faturarAluguel(tx: Prisma.TransactionClient, origem: "RECEBIMENTO" | "CONTA_LEGADO",
  origemId: string, quitadoEm: string | null) {
  await registrarEventoDeAluguel(tx, { origem, origemId, evento: "FATURAMENTO", data: hojeISO(), canal: "BRISA" });
  if (quitadoEm) await registrarEventoDeAluguel(tx, { origem, origemId, evento: "QUITACAO", data: quitadoEm, canal: "BRISA" });
}

function repasse(form: FormData, campo: string) {
  const texto = campoLancamento(form, campo);
  return !texto || /^0(?:[,.]0{1,2})?$/.test(texto) ? 0 : valorLancamento(texto);
}

function registrarEntrada(tx: Prisma.TransactionClient, entrada: { id: string; recebimentoId: string; data: string; valor: number; descricao: string }) {
  return tx.lancamentoCaixa.create({
    data: {
      id: entrada.id, recebimentoManualId: entrada.recebimentoId, mesReferencia: entrada.data.slice(0, 7),
      centroCusto: "GERAL", tipo: "ENTRADA", data: entrada.data, valor: entrada.valor,
      descricao: `Recebimento · ${entrada.descricao}`, criadoManualBrisa: true,
    },
    select: { id: true },
  });
}

async function registrarEntradaContratoLegado(tx: Prisma.TransactionClient, entrada: {
  id: string; contaId: string; dataPagamento: string; valor: number; descricao: string; via: string; usuarioId: string;
}) {
  await tx.lancamentoCaixa.create({ data: {
    id: entrada.id, mesReferencia: entrada.dataPagamento.slice(0, 7), centroCusto: "GERAL", tipo: "ENTRADA",
    data: entrada.dataPagamento, valor: entrada.valor, descricao: `Recebimento · ${entrada.descricao}`, criadoManualBrisa: true,
  } });
  await tx.baixaContaReceberContratoLegado.create({ data: {
    id: entrada.id, contaId: entrada.contaId, lancamentoCaixaId: entrada.id, valor: entrada.valor,
    dataPagamento: entrada.dataPagamento, via: entrada.via, usuarioId: entrada.usuarioId, criadoEm: new Date(),
  } });
}

async function mesFechado(tx: Prisma.TransactionClient, mes: string, dataPagamento: string) {
  const meses = [mes, ...(dataPagamento ? [dataPagamento.slice(0, 7)] : [])];
  return Boolean(await tx.fechamentoMensal.findFirst({ where: { mesLancamento: { in: meses } }, select: { id: true } }));
}

function concluirBaixa(retorno: string): never {
  revalidatePath("/", "layout");
  const destino = new URL(validarRetornoFinanceiro(retorno) ?? "/recebimentos", "http://brisa.local");
  destino.searchParams.set("ok", "Recebimento registrado no caixa.");
  redirect(`${destino.pathname}?${destino.searchParams.toString()}`);
}

export async function salvarRecebimentoManual(id: string, _estado: { erro?: string }, form: FormData): Promise<{ erro?: string }> {
  await exigirPermissaoAcesso("recebimentos.editar", { global: true });
  await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  const acesso = await acessoAtual();
  if (!idLancamentoValido(id)) return { erro: "Abra o formulário novamente para registrar a conta." };

  const contratoId = campoLancamento(form, "contratoId");
  const descricao = campoLancamento(form, "descricao");
  const vencimento = campoLancamento(form, "vencimento");
  const valor = valorLancamento(campoLancamento(form, "valor"));
  if (!contratoId) return { erro: "Selecione um contrato." };
  if (!descricao || descricao.length > 500) return { erro: "Informe a descrição com até 500 caracteres." };
  if (acesso.perfil !== "ADMINISTRADOR" && contemComissaoRestrita(descricao)) return { erro: "Este lançamento está restrito ao administrador." };
  if (valor === null) return { erro: "Informe um valor maior que zero." };
  if (!dataLancamentoValida(vencimento)) return { erro: "Informe uma data de vencimento válida." };

  const dataPagamento = campoLancamento(form, "dataPagamento");
  const valorRecebido = campoLancamento(form, "recebido");
  const modo = campoLancamento(form, "modoPagamento");
  if (modo && !["ABERTO", "TOTAL", "PARCIAL"].includes(modo)) return { erro: "Escolha a situação do recebimento." };
  if (modo === "ABERTO" && dataPagamento) return { erro: "Uma conta em aberto não pode ter data de recebimento." };
  if ((modo === "TOTAL" || modo === "PARCIAL") && !dataPagamento) return { erro: "Informe a data do recebimento." };
  if (modo === "TOTAL" && valorRecebido) return { erro: "Escolha recebimento parcial para informar outro valor." };
  if (valorRecebido && !dataPagamento) return { erro: "Informe a data do recebimento." };
  if (dataPagamento && !dataLancamentoValida(dataPagamento)) return { erro: "Informe uma data de recebimento válida." };
  const recebido = dataPagamento ? (valorRecebido ? valorLancamento(valorRecebido) : valor) : null;
  if (modo === "PARCIAL" && (!recebido || recebido >= valor)) return { erro: "No recebimento parcial, informe um valor maior que zero e menor que o total da conta." };
  if (dataPagamento && (recebido === null || recebido > valor)) return { erro: "O valor recebido deve ser positivo e até o valor da conta." };
  const via = dataPagamento ? campoLancamento(form, "via") : null;
  if (via !== null && !VIAS.has(via)) return { erro: "Informe a forma de recebimento." };
  if (dataPagamento) await exigirPermissaoAcesso("caixa.editar", { global: true });

  const mes = vencimento.slice(0, 7);
  const contratoWidesysId = contratoId.startsWith("WIDESYS:") ? contratoId.slice("WIDESYS:".length) : null;
  const aluguel = campoLancamento(form, "aluguel") === "sim";
  const iptu = aluguel ? repasse(form, "iptu") : 0;
  const cond = aluguel ? repasse(form, "cond") : 0;
  if (iptu === null || cond === null || iptu + cond >= valor) return { erro: "Confira o IPTU e o condomínio. A soma deve ser menor que o valor total." };
  try {
    const erro = await prisma.$transaction(async tx => {
      if (await mesFechado(tx, mes, dataPagamento)) {
        return "O mês da conta ou do recebimento está fechado.";
      }
      if (contratoWidesysId !== null) {
        if (!idLancamentoValido(contratoWidesysId)) return "Selecione um contrato válido.";
        const contrato = await buscarContratoWidesysParaRecebimento(tx, contratoWidesysId);
        if (!contrato) return "Selecione um contrato vigente e disponível.";
        if (await tx.recebimento.findUnique({ where: { id }, select: { id: true } })) return "Este formulário já foi utilizado. Abra uma nova conta pela lista.";

        const titulosExistentes = await tx.tituloFinanceiroLegado.findMany({
          where: {
            origem: "WIDESYS", escopo: "TITULO_RECEBER", natureza: "RECEBER", contratoLegadoId: contrato.legadoId,
            vencimento, valorDevido: valor, situacaoNormalizada: { not: "CANCELADO" },
            statusImportacao: { notIn: ["QUARENTENA", "AUSENTE_NA_FONTE"] },
          }, select: { id: true },
        });
        for (const titulo of titulosExistentes) {
          if (await recursoEstaAtivo(tx, "TITULO", `WIDESYS:RECEBER:${titulo.id}`)) {
            return "Há um título importado para este contrato com o mesmo vencimento e valor. Confira a conta existente antes de cadastrar outra.";
          }
        }
        const chaveDuplicidade = createHash("sha256").update(JSON.stringify([
          contrato.id, vencimento, valor, normalizar(descricao),
        ])).digest("hex");
        const empreendimentoId = campoLancamento(form, "empreendimentoId");
        if (aluguel && (!empreendimentoId || !await tx.empreendimento.findFirst({
          where: { id: empreendimentoId, ativo: true }, select: { id: true },
        }) || !await recursoEstaAtivo(tx, "EMPREENDIMENTO", empreendimentoId))) {
          return "Selecione um empreendimento ativo para o aluguel.";
        }
        await tx.contaReceberContratoLegado.create({ data: {
          id, contratoLegadoId: contrato.id, descricao, valor, recebido: recebido ?? 0, competencia: mes, vencimento,
          dataPagamento: dataPagamento || null, via, chaveDuplicidade, usuarioId: acesso.usuarioId,
          restrito: contemComissaoRestrita(descricao), criadoEm: new Date(),
          aluguel: aluguel ? { create: {
            empreendimentoId, iptu, cond, taxaBps: await taxaComissaoParaMes(mes, empreendimentoId, tx),
          } } : undefined,
        } });
        if (recebido !== null) await registrarEntradaContratoLegado(tx, {
          id, contaId: id, dataPagamento, valor: recebido, descricao, via: via!, usuarioId: acesso.usuarioId,
        });
        if (aluguel) await faturarAluguel(tx, "CONTA_LEGADO", id, recebido === valor ? dataPagamento : null);
        return null;
      }
      const contrato = await tx.contrato.findFirst({
        where: { id: contratoId, status: { in: ["ativo", "acordo"] }, unidade: { ativo: true, empreendimento: { ativo: true } } },
        select: { id: true, unidadeId: true, unidade: { select: { empreendimentoId: true } } },
      });
      if (!contrato) return "Selecione um contrato ativo.";
      const empreendimentoId = contrato.unidade.empreendimentoId;
      if (!await recursoEstaAtivo(tx, "CONTRATO", contrato.id) || !await recursoEstaAtivo(tx, "UNIDADE", contrato.unidadeId) || !await recursoEstaAtivo(tx, "EMPREENDIMENTO", empreendimentoId)) {
        return "O contrato ou imóvel selecionado está indisponível.";
      }
      await tx.recebimento.create({
        data: {
          id, contratoId: contrato.id, empreendimentoId, valor: valor - iptu - cond, iptu, cond, recebido, via,
          taxaComissaoBps: await taxaComissaoParaMes(mes, empreendimentoId, tx),
          criadoManualBrisa: true, aluguelFiscal: aluguel, vencimentoManual: vencimento, mesLancamento: mes, competencia: mes,
          dataPagamento: dataPagamento || null, observacao: descricao,
        },
      });
      if (recebido !== null) await registrarEntrada(tx, { id, recebimentoId: id, data: dataPagamento, valor: recebido, descricao });
      if (aluguel) await faturarAluguel(tx, "RECEBIMENTO", id, recebido === valor ? dataPagamento : null);
      return null;
    });
    if (erro) return { erro };
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") return { erro: "Já existe uma cobrança com estes dados ou este formulário já foi enviado. Consulte a lista antes de tentar novamente." };
    throw erro;
  }
  revalidatePath("/", "layout");
  const mensagem = recebido === null ? "Conta a receber salva em aberto."
    : recebido === valor ? "Conta quitada e entrada registrada no caixa."
    : "Recebimento parcial registrado no caixa. O saldo continua em aberto.";
  redirect(aposSalvarConta("/recebimentos", acesso, mes, `BRISA:RECEBER:${id}`, mensagem));
}

export async function registrarBaixaRecebimentoManual(recebimentoId: string, id: string, retorno: string, _estado: { erro?: string }, form: FormData): Promise<{ erro?: string }> {
  const acesso = await exigirPermissaoAcesso("recebimentos.editar", { global: true });
  await exigirPermissaoAcesso("caixa.editar", { global: true });
  await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  if (!idLancamentoValido(id) || !idLancamentoValido(recebimentoId)) return { erro: "Abra a conta novamente para registrar o recebimento." };

  const valor = valorLancamento(campoLancamento(form, "valor"));
  const data = campoLancamento(form, "dataPagamento");
  const via = campoLancamento(form, "via");
  if (valor === null) return { erro: "Informe um valor maior que zero." };
  if (!dataLancamentoValida(data)) return { erro: "Informe uma data de recebimento válida." };
  if (!VIAS.has(via)) return { erro: "Informe a forma de recebimento." };
  try {
    const erro = await prisma.$transaction(async tx => {
      const titulo = await tx.recebimento.findFirst({
        where: { id: recebimentoId, criadoManualBrisa: true },
        select: { mesLancamento: true, valor: true, iptu: true, cond: true, recebido: true, observacao: true, aluguelFiscal: true },
      });
      if (!await recursoEstaAtivo(tx, "TITULO", `BRISA:RECEBER:${recebimentoId}`)) return "Conta indisponível.";
      if (!titulo) {
        const conta = await tx.contaReceberContratoLegado.findUnique({
          where: { id: recebimentoId }, include: { aluguel: { select: { contaId: true } } },
        });
        if (!conta || conta.restrito && acesso.perfil !== "ADMINISTRADOR") return "Conta indisponível.";
        if (await mesFechado(tx, conta.competencia, data)) return "O mês da conta ou do recebimento está fechado.";
        const recebido = conta.recebido + valor;
        if (recebido > conta.valor) return "O valor informado ultrapassa o saldo em aberto.";
        const atualizado = await tx.contaReceberContratoLegado.updateMany({
          where: { id: recebimentoId, recebido: conta.recebido }, data: { recebido, dataPagamento: data, via },
        });
        if (atualizado.count !== 1) return "A conta mudou. Atualize e confira o saldo.";
        await registrarEntradaContratoLegado(tx, {
          id, contaId: recebimentoId, dataPagamento: data, valor, descricao: conta.descricao, via, usuarioId: acesso.usuarioId,
        });
        if (conta.aluguel && recebido === conta.valor) {
          await registrarEventoDeAluguel(tx, { origem: "CONTA_LEGADO", origemId: recebimentoId, evento: "QUITACAO", data, canal: "BRISA" });
        }
        return null;
      }
      if (acesso.perfil !== "ADMINISTRADOR" && contemComissaoRestrita(titulo.observacao)) return "Conta indisponível.";
      if (await mesFechado(tx, titulo.mesLancamento, data)) return "O mês da conta ou do recebimento está fechado.";
      const recebido = (titulo.recebido ?? 0) + valor;
      if (recebido > titulo.valor + titulo.iptu + titulo.cond) return "O valor informado ultrapassa o saldo em aberto.";
      const atualizado = await tx.recebimento.updateMany({
        where: { id: recebimentoId, recebido: titulo.recebido, reservaEmissaoToken: null, boletos: { none: {} }, pagamentos: { none: {} } },
        data: { recebido, dataPagamento: data, via },
      });
      if (atualizado.count !== 1) return "A conta mudou ou tem uma operação bancária vinculada. Atualize e confira o saldo.";
      await registrarEntrada(tx, { id, recebimentoId, data, valor, descricao: titulo.observacao ?? "Conta a receber" });
      if (titulo.aluguelFiscal && recebido === titulo.valor + titulo.iptu + titulo.cond) {
        await registrarEventoDeAluguel(tx, { origem: "RECEBIMENTO", origemId: recebimentoId, evento: "QUITACAO", data, canal: "BRISA" });
      }
      return null;
    });
    if (erro) return { erro };
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") return { erro: "Este recebimento já foi enviado. Consulte a conta antes de repetir." };
    throw erro;
  }
  concluirBaixa(retorno);
}

export async function registrarBaixaRecebimentoWidesys(tituloId: string, id: string, retorno: string, _estado: { erro?: string }, form: FormData): Promise<{ erro?: string }> {
  const acesso = await exigirPermissaoAcesso("recebimentos.editar", { global: true });
  await exigirPermissaoAcesso("caixa.editar", { global: true });
  await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  if (!idLancamentoValido(id) || !idLancamentoValido(tituloId)) return { erro: "Abra a conta novamente para registrar o recebimento." };

  const valor = valorLancamento(campoLancamento(form, "valor"));
  const dataPagamento = campoLancamento(form, "dataPagamento");
  const via = campoLancamento(form, "via");
  if (valor === null) return { erro: "Informe um valor maior que zero." };
  if (!dataLancamentoValida(dataPagamento)) return { erro: "Informe uma data de recebimento válida." };
  if (!VIAS.has(via)) return { erro: "Informe a forma de recebimento." };

  try {
    const erro = await prisma.$transaction(async tx => {
      const titulo = await tx.tituloFinanceiroLegado.findFirst({
        where: { id: tituloId, origem: "WIDESYS", escopo: "TITULO_RECEBER", natureza: "RECEBER" },
        select: {
          competencia: true, vencimento: true, valorDevido: true, valorPago: true, valorAberto: true,
          situacaoNormalizada: true, statusImportacao: true, planoContaRotulo: true, tipoCobrancaRotulo: true,
          numeroDocumento: true,
        },
      });
      if (!titulo || !await recursoEstaAtivo(tx, "TITULO", `WIDESYS:RECEBER:${tituloId}`)) return "Conta indisponível.";
      const restritoNaOrigem = contemComissaoRestrita([titulo.planoContaRotulo, titulo.tipoCobrancaRotulo]);
      if (restritoNaOrigem && acesso.perfil !== "ADMINISTRADOR") return "Conta indisponível.";

      const envioAnterior = await tx.recebimentoWidesysLocal.findUnique({ where: { id } });
      if (envioAnterior) {
        if (envioAnterior.restrito && acesso.perfil !== "ADMINISTRADOR") return "Conta indisponível.";
        return envioAnterior.tituloId === tituloId && envioAnterior.valor === valor
          && envioAnterior.dataPagamento === dataPagamento && envioAnterior.via === via
          ? null : "Este formulário já foi utilizado. Abra o título novamente.";
      }

      const baixas = await tx.recebimentoWidesysLocal.findMany({
        where: { tituloId }, orderBy: [{ criadoEm: "asc" }, { id: "asc" }],
        select: { valor: true, restrito: true, valorDevidoOrigemNaBaixa: true, valorPagoOrigemNaBaixa: true, valorAbertoOrigemNaBaixa: true },
      });
      const restrito = restritoNaOrigem || baixas.some(baixa => baixa.restrito);
      if (restrito && acesso.perfil !== "ADMINISTRADOR") return "Conta indisponível.";
      const primeira = baixas[0];
      if (!primeira) {
        if (titulo.situacaoNormalizada === "CANCELADO" || ["QUARENTENA", "AUSENTE_NA_FONTE"].includes(titulo.statusImportacao)) return "O título precisa estar ativo e válido para receber uma baixa.";
        const importacaoEmAndamento = await tx.importacaoLegadoLote.findFirst({
          where: { origem: "WIDESYS", status: "PROCESSANDO" }, select: { id: true },
        });
        if (importacaoEmAndamento) return "Aguarde a importação do Widesys terminar e confira o saldo novamente.";
      }

      const mesTitulo = titulo.competencia?.slice(0, 7);
      const mes = mesTitulo && RE_MES.test(mesTitulo) ? mesTitulo : titulo.vencimento?.slice(0, 7) ?? "";
      if (await mesFechado(tx, mes, dataPagamento)) return "O mês da conta ou do recebimento está fechado.";

      const valorDevidoOrigemNaBaixa = primeira?.valorDevidoOrigemNaBaixa ?? titulo.valorDevido;
      const valorPagoOrigemNaBaixa = primeira?.valorPagoOrigemNaBaixa ?? titulo.valorPago ?? 0;
      const valorAbertoOrigemNaBaixa = primeira?.valorAbertoOrigemNaBaixa ?? titulo.valorAberto;
      if (valorDevidoOrigemNaBaixa === null || valorAbertoOrigemNaBaixa === null) return "Confira os valores do título antes de registrar a baixa.";
      const totalBrisa = baixas.reduce((total, baixa) => total + baixa.valor, 0);
      if (valor > valorAbertoOrigemNaBaixa - totalBrisa) return "O valor informado ultrapassa o saldo em aberto.";

      await tx.lancamentoCaixa.create({ data: {
        id, mesReferencia: dataPagamento.slice(0, 7), centroCusto: "GERAL", tipo: "ENTRADA",
        data: dataPagamento, valor, criadoManualBrisa: true,
        descricao: [restrito ? "Recebimento de comissão" : "Recebimento", "Título Widesys", titulo.numeroDocumento].filter(Boolean).join(" · "),
      } });
      await tx.recebimentoWidesysLocal.create({ data: {
        id, tituloId, lancamentoCaixaId: id, valor, dataPagamento, via, usuarioId: acesso.usuarioId, restrito, criadoEm: new Date(),
        valorDevidoOrigemNaBaixa, valorPagoOrigemNaBaixa, valorAbertoOrigemNaBaixa,
      } });
      // A primeira baixa fixa o saldo original. As importações posteriores
      // podem já espelhar parte das baixas locais e não são somadas de novo.
      if (totalBrisa + valor === valorAbertoOrigemNaBaixa && !restrito && await ehAluguelImportado(tx, tituloId)) {
        await registrarEventoDeAluguel(tx, { origem: "TITULO_WIDESYS", origemId: tituloId, evento: "QUITACAO", data: dataPagamento, canal: "BRISA" });
      }
      return null;
    });
    if (erro) return { erro };
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034", "P1008"].includes(erro.code)) {
      return { erro: "O título está sendo atualizado. Confira o saldo antes de enviar novamente." };
    }
    throw erro;
  }
  concluirBaixa(retorno);
}
