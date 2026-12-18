import "server-only";
import type { Prisma } from "@prisma/client";
import { calcularRecebimento } from "@/lib/dominio/comissao";
import { mesesEntre } from "@/lib/dominio/periodo";
import { mesOperacionalUnificado } from "@/lib/unificacao/periodo";
import { fontesComissao, lerHistorico } from "./historico";
import { carregarRegras, empreendimentosAtivos } from "./regras";

type Banco = Prisma.TransactionClient;

export async function consultarTaxas(tx: Banco, de: string, ate: string) {
  const [empreendimentos, regras] = await Promise.all([empreendimentosAtivos(tx), carregarRegras(tx)]);
  return mesesEntre(de.slice(0, 7), ate.slice(0, 7)).flatMap(mes => empreendimentos.map(e => {
    const { taxaBps, vigencia, propria } = regras.resolver(e.id, mes);
    return { empreendimento: e.nome, mes, taxaBps, vigencia, origem: propria ? "Personalizada" : "Padrão" };
  }));
}

type Apuracao = { empreendimento: string; mes: string; recebido: number; base: number; comissao: number; quantidade: number };

/** A unidade de apuração é o título. As baixas já compõem o recebido acumulado. */
export async function consultarComissoes(tx: Banco, de: string, ate: string) {
  const inicio = de.slice(0, 7);
  const fim = ate.slice(0, 7);
  const [contexto, alugueis] = await Promise.all([
    fontesComissao(tx),
    tx.aluguelContratoLegado.findMany({
      where: { conta: { competencia: { gte: inicio, lte: fim }, recebido: { gt: 0 } } },
      include: { empreendimento: { select: { nome: true } } },
    }),
  ]);
  const { linhas, dados } = contexto;
  const { itens, empreendimentos } = await lerHistorico(tx, inicio, fim, contexto);
  const nativos = new Map(dados.recebimentos.map(r => [r.id, r]));
  const contratosImportados = new Map(alugueis.map(a => [a.contaId, a]));
  const grupos = new Map<string, Apuracao>();
  function acumular(empreendimento: string, mes: string, recebido: number, base: number, comissao: number) {
    const chave = mes + ":" + empreendimento;
    const linha = grupos.get(chave) ?? { empreendimento, mes, recebido: 0, base: 0, comissao: 0, quantidade: 0 };
    linha.recebido += recebido;
    linha.base += base;
    linha.comissao += comissao;
    linha.quantidade++;
    grupos.set(chave, linha);
  }
  let semBase = 0;
  for (const item of itens) {
    if (item.estado === "PENDENTE") semBase++;
    if (item.empreendimento && item.base !== null && item.comissao !== null
      && (item.estado === "AUTOMATICO" || item.estado === "REVISADO")) {
      acumular(item.empreendimento, item.mes, item.recebido, item.base, item.comissao);
    }
  }
  for (const titulo of linhas) {
    if (titulo.origem === "WIDESYS" || !titulo.contabiliza || !titulo.pago || titulo.pago <= 0 || titulo.restrito) continue;
    const nativo = titulo.origem === "BRISA" && !titulo.contaContratoLegado ? nativos.get(titulo.origemId) : undefined;
    const mes = nativo?.mesLancamento ?? mesOperacionalUnificado(titulo);
    if (!mes || mes < inicio || mes > fim) continue;
    const aluguel = titulo.contaContratoLegado ? contratosImportados.get(titulo.origemId) : undefined;
    const insumos = aluguel ? {
      valor: (titulo.valor ?? 0) - aluguel.iptu - aluguel.cond, iptu: aluguel.iptu, cond: aluguel.cond,
      recebido: titulo.pago, taxaComissaoBps: aluguel.taxaBps, empreendimento: aluguel.empreendimento,
    } : nativo;
    if (!insumos || insumos.valor <= 0 || titulo.pago < insumos.iptu + insumos.cond) {
      semBase++;
      continue;
    }
    const resultado = calcularRecebimento(insumos);
    acumular(insumos.empreendimento.nome, mes, titulo.pago, resultado.baseCalculo ?? 0, resultado.comissao ?? 0);
  }
  return {
    linhas: [...grupos.values()].sort((a, b) => a.mes.localeCompare(b.mes) || a.empreendimento.localeCompare(b.empreendimento, "pt-BR")),
    semBase,
    ...(itens.length ? { historico: { itens, empreendimentos } } : {}),
  };
}
