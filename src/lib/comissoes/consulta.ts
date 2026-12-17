import "server-only";
import type { Prisma } from "@prisma/client";
import { calcularRecebimento } from "@/lib/dominio/comissao";
import { mesesEntre } from "@/lib/dominio/periodo";
import { filtrarFontesGovernadas } from "@/lib/governanca/filtros";
import { carregarDadosFontesUnificacao, derivarFontesUnificacao } from "@/lib/unificacao/fontes";
import { mesOperacionalUnificado } from "@/lib/unificacao/periodo";
import { projetarFinanceiroWidesys } from "@/lib/unificacao/projecao-widesys";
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
  const [dados, governados, alugueis] = await Promise.all([
    carregarDadosFontesUnificacao(tx, "RECEBER", false),
    tx.recursoGovernado.findMany({ where: { tipo: "TITULO", status: { not: "ATIVO" } }, select: { tipo: true, origemId: true, status: true } }),
    tx.aluguelContratoLegado.findMany({
      where: { conta: { competencia: { gte: inicio, lte: fim }, recebido: { gt: 0 } } },
      include: { empreendimento: { select: { nome: true } } },
    }),
  ]);
  const fontes = (await derivarFontesUnificacao(dados, false)).filter(f => f.dominio === "RECEBER");
  const { linhas } = projetarFinanceiroWidesys(filtrarFontesGovernadas(fontes, governados), []);
  const nativos = new Map(dados.recebimentos.map(r => [r.id, r]));
  const contratosImportados = new Map(alugueis.map(a => [a.contaId, a]));
  const grupos = new Map<string, Apuracao>();
  let semBase = 0;
  for (const titulo of linhas) {
    if (!titulo.contabiliza || !titulo.pago || titulo.pago <= 0 || titulo.restrito) continue;
    const nativo = titulo.origem === "BRISA" && !titulo.contaContratoLegado ? nativos.get(titulo.origemId) : undefined;
    const mes = nativo?.mesLancamento ?? mesOperacionalUnificado(titulo);
    if (!mes || mes < inicio || mes > fim) continue;
    const aluguel = titulo.contaContratoLegado ? contratosImportados.get(titulo.origemId) : undefined;
    const insumos = aluguel ? {
      valor: (titulo.valor ?? 0) - aluguel.iptu - aluguel.cond, iptu: aluguel.iptu, cond: aluguel.cond,
      recebido: titulo.pago, taxaComissaoBps: aluguel.taxaBps, empreendimento: aluguel.empreendimento,
    } : nativo;
    // O total de um título do Widesys não comprova o valor do aluguel líquido.
    if (!insumos || insumos.valor <= 0 || titulo.pago < insumos.iptu + insumos.cond) {
      semBase++;
      continue;
    }
    const resultado = calcularRecebimento(insumos);
    const empreendimento = insumos.empreendimento.nome;
    const chave = mes + ":" + empreendimento;
    const linha = grupos.get(chave) ?? { empreendimento, mes, recebido: 0, base: 0, comissao: 0, quantidade: 0 };
    linha.recebido += titulo.pago;
    linha.base += resultado.baseCalculo ?? 0;
    linha.comissao += resultado.comissao ?? 0;
    linha.quantidade++;
    grupos.set(chave, linha);
  }
  return {
    linhas: [...grupos.values()].sort((a, b) => a.mes.localeCompare(b.mes) || a.empreendimento.localeCompare(b.empreendimento, "pt-BR")),
    semBase,
  };
}
