import "server-only";
import { calcularApuracao, totalLimpeza } from "../consultas/temporada";
import { prisma } from "../db";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { normalizar } from "../dominio/normalizacao";
import { filtroGovernanca } from "../governanca/filtros";
import { coluna, dinheiro, linha, numero, taxa, unitario, type Tabela } from "./carteira-tabela";
import type { JanelaFluxo } from "./fluxo";

const porTipo = new Map([
  ["ENERGIA", "Energia"], ["CONDO", "Condomínio"], ["IPTU", "IPTU"],
  ["EXTRA", "Extras"], ["LIMPEZA", "Limpeza lançada como despesa"],
]);

async function lerTemporada(janela: JanelaFluxo) {
  const competencia = { gte: janela.de.slice(0, 7), lte: janela.ate.slice(0, 7) };
  const base = { competencia: true, unidadeTemporada: { select: { codigo: true } } } as const;
  return prisma.$transaction(async tx => {
    const limpezas = await tx.limpeza.findMany({
      where: { competencia, ...await filtroGovernanca(tx, "TEMPORADA_LIMPEZA") },
      select: { ...base, quantidade: true, valorUnitario: true, extraPdl: true },
      orderBy: [{ competencia: "asc" }, { unidadeTemporada: { codigo: "asc" } }, { id: "asc" }],
    });
    const despesas = await tx.despesaTemporada.findMany({
      where: { competencia, ...await filtroGovernanca(tx, "TEMPORADA_DESPESA") },
      select: { ...base, tipo: true, valor: true },
    });
    const recebimentos = await tx.recebimentoTemporada.findMany({
      where: { competencia, ...await filtroGovernanca(tx, "TEMPORADA_RECEBIMENTO") },
      select: { ...base, plataforma: true, valor: true },
    });
    return { limpezas, despesas, recebimentos };
  });
}

function porCategoria(itens: { categoria: string; valor: number }[], receita: boolean): Tabela {
  const grupos = new Map<string, { total: number; quantidade: number }>();
  let soma = 0;
  for (const item of itens) {
    const grupo = grupos.get(item.categoria) ?? { total: 0, quantidade: 0 };
    soma += item.valor;
    grupo.total += item.valor;
    grupo.quantidade++;
    grupos.set(item.categoria, grupo);
  }
  return {
    filtros: receita ? "Repasses e hospedagens por canal. Média por recebimento registrado."
      : "Despesas lançadas e limpezas calculadas pela quantidade, valor unitário e adicional.",
    resumo: [numero(receita ? "Canais" : "Tipos de gasto", grupos.size),
      numero("Lançamentos", itens.length), dinheiro(receita ? "Receita" : "Gasto total", soma)],
    colunas: [coluna(receita ? "Plataforma" : "Tipo de gasto", 230), coluna("Lançamentos", 110, "numero"),
      unitario("Média por lançamento", 155), coluna("Total", 155, "dinheiro"), coluna("Participação", 140, "percentual")],
    linhas: [...grupos].sort(([a, x], [b, y]) => y.total - x.total || a.localeCompare(b, "pt-BR"))
      .map(([nome, g]) => linha(nome, g.quantidade, Math.round(g.total / g.quantidade), g.total, taxa(g.total, soma))),
  };
}

export async function montarTemporada(id: string, janela: JanelaFluxo): Promise<Tabela> {
  const dados = await lerTemporada(janela);
  const total = calcularApuracao(dados);
  if (id === "temporada-limpezas") {
    const quantidade = dados.limpezas.reduce((s, l) => s + l.quantidade, 0);
    const adicionais = dados.limpezas.reduce((s, l) => s + l.extraPdl, 0);
    return {
      filtros: "Custo de cada registro de limpeza, incluindo os adicionais pagos no mês.",
      resumo: [numero("Limpezas", quantidade), dinheiro("Adicionais", adicionais), dinheiro("Total", total.totalLimpezas)],
      colunas: [coluna("Competência", 110, "data"), coluna("Unidade", 150), coluna("Limpezas", 95, "numero"),
        unitario("Valor unitário", 145), coluna("Extra / PDL", 145, "dinheiro"), coluna("Total", 145, "dinheiro")],
      linhas: dados.limpezas.map(l => linha(l.competencia, l.unidadeTemporada.codigo,
        l.quantidade, l.valorUnitario, l.extraPdl, totalLimpeza(l))),
    };
  }
  if (id === "temporada-plataformas") return porCategoria(dados.recebimentos.map(r => ({
    categoria: contemComissaoRestrita(r.plataforma) ? "Outros" : normalizar(r.plataforma) || "Sem plataforma", valor: r.valor,
  })), true);
  if (id === "temporada-despesas") return porCategoria([
    ...dados.despesas.map(d => ({ categoria: porTipo.get(d.tipo) ?? "Outros", valor: d.valor })),
    ...dados.limpezas.map(l => ({ categoria: "Serviço de limpeza", valor: totalLimpeza(l) })),
  ], false);

  const mensal = id === "temporada-mensal";
  const grupos = new Map<string, typeof dados>();
  function grupo(item: { competencia: string; unidadeTemporada: { codigo: string } | null }) {
    const chave = mensal ? item.competencia : item.unidadeTemporada?.codigo ?? "";
    const atual = grupos.get(chave) ?? { limpezas: [], despesas: [], recebimentos: [] };
    grupos.set(chave, atual);
    return atual;
  }
  for (const l of dados.limpezas) grupo(l).limpezas.push(l);
  for (const d of dados.despesas) grupo(d).despesas.push(d);
  for (const r of dados.recebimentos) grupo(r).recebimentos.push(r);
  return {
    filtros: mensal ? "Competências com lançamentos na operação de temporada."
      : "Os lançamentos sem unidade ficam em uma linha própria, sem rateio presumido.",
    resumo: [dinheiro("Receitas", total.receita), dinheiro("Despesas e limpezas", total.despesa), dinheiro("Resultado", total.lucro)],
    colunas: [coluna(mensal ? "Competência" : "Unidade", 120, mensal ? "data" : "texto"), coluna("Receitas", 125, "dinheiro"),
      coluna("Despesas", 125, "dinheiro"), coluna("Limpezas", 115, "dinheiro"), coluna("Gasto total", 110, "dinheiro"),
      coluna("Resultado", 110, "dinheiro"), coluna("Margem", 85, "percentual")],
    linhas: [...grupos].sort(([a], [b]) => a.localeCompare(b, "pt-BR", { numeric: true })).map(([chave, g]) => {
      const a = calcularApuracao(g);
      return linha(chave || "Sem unidade", a.receita, a.despesasLancadas,
        a.totalLimpezas, a.despesa, a.lucro, taxa(a.lucro, a.receita));
    }),
  };
}
