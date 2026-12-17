import { formatarDataCurta } from "../dominio/periodo";
import { formatarCompetencia } from "../dominio/normalizacao";
import type { LinhaConta } from "./contas";
import type { FluxoConsultado } from "./consulta-fluxo";
import { mesValido } from "./fluxo";
import type { Relatorio } from "./tipos";

function emissao() {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date());
}

// Comprimir sequências preservando lacunas na seleção, inclusive na virada do ano.
export function rotuloCompetencias(meses: string[]) {
  const grupos: string[][] = [];
  for (const mes of [...new Set(meses)].sort()) {
    const grupo = grupos.at(-1), ultimo = grupo?.at(-1);
    if (!grupo || !ultimo || !mesValido(mes)) { grupos.push([mes]); continue; }
    const [a,m] = ultimo.split("-").map(Number);
    if (new Date(Date.UTC(a, m, 1)).toISOString().slice(0,7) === mes) grupo.push(mes);
    else grupos.push([mes]);
  }
  return grupos.map(g => g.length === 1 ? formatarCompetencia(g[0])
    : formatarCompetencia(g[0]) + " a " + formatarCompetencia(g.at(-1)!)).join(", ") || "Todas as competências";
}

export function montarContas(dominio: "PAGAR" | "RECEBER", contas: LinhaConta[], meses: string[], p: URLSearchParams): Relatorio {
  const pagar = dominio === "PAGAR";
  const pago = pagar ? "Pago" : "Recebido";
  const de = p.get("de"), ate = p.get("ate");
  const filtros = [
    p.get("q") && "Busca “" + p.get("q") + "”",
    p.get("vencidos") === "1" ? "Vencidas" : p.get("situacao") === "aberto" ? "Em aberto" :
      p.get("situacao") === "quitado" ? (pagar ? "Pagas" : "Recebidas") : null,
    de && "Vencimento a partir de " + formatarDataCurta(de),
    ate && "Vencimento até " + formatarDataCurta(ate),
    p.get("estado") === "AUSENTE" ? "Ausentes na origem" : p.get("estado") === "QUARENTENA" ? "Inconsistências" :
      p.get("estado") === "ATIVO" ? "Ativos" : null,
    p.get("papel"),
    contas.some(l => !l.contabiliza) && "* Fora dos totais",
  ].filter(Boolean);
  const somar = (campo: "devido" | "pago" | "aberto") => contas.reduce((s,l) => s + (l.contabiliza ? l[campo] : 0), 0);
  return {
    titulo: pagar ? "Contas a pagar" : "Contas a receber",
    emitidoEm: emissao(), periodo: rotuloCompetencias(meses),
    filtros: filtros.join("  ·  ") || "Todas as situações visíveis",
    resumo: [{ rotulo:"Devido", valor:somar("devido") }, { rotulo:pago, valor:somar("pago") }, { rotulo:"Em aberto", valor:somar("aberto") }],
    colunas: [
      { titulo:"ID", tipo:"texto", largura:51 },
      { titulo:"Competência", tipo:"data", largura:61 },
      { titulo:"Vencimento", tipo:"data", largura:58 },
      { titulo:pagar ? "Fornecedor" : "Cliente", tipo:"texto", largura:114 },
      { titulo:"Descrição", tipo:"texto", largura:116 },
      { titulo:"Origem", tipo:"texto", largura:54 },
      { titulo:"Situação", tipo:"texto", largura:63 },
      { titulo:"Última baixa", tipo:"data", largura:59 },
      { titulo:"Devido", tipo:"dinheiro", largura:76 },
      { titulo:pago, tipo:"dinheiro", largura:76 },
      { titulo:"Em aberto", tipo:"dinheiro", largura:76 },
    ],
    linhas: contas.map(l => ({
      contabiliza: l.contabiliza,
      celulas: [l.id, l.competencia, l.vencimento, l.titulo, l.descricao, l.origem, l.situacao + (l.contabiliza ? "" : " *"),
        l.dataPagamento, l.devido, l.pago, l.aberto],
    })),
  };
}

export function montarFluxo(f: FluxoConsultado): Relatorio {
  return {
    titulo:"Fluxo de caixa", emitidoEm: emissao(),
    periodo: formatarDataCurta(f.janela.de) + " a " + formatarDataCurta(f.janela.ate) + "  ·  " + f.conta,
    filtros: ["Data de lançamento", f.aviso, f.semConta && f.janela.conta !== "todas" && f.janela.conta !== "sem"
      ? "Movimentos sem conta vinculada ficam fora desta conta." : null].filter(Boolean).join("  ·  "),
    resumo: [
      {rotulo:"Saldo inicial", valor:f.inicial}, {rotulo:"Entradas", valor:f.entradas},
      {rotulo:"Saídas", valor:-f.saidas || 0}, {rotulo:"Variação", valor:f.variacao}, {rotulo:"Saldo final", valor:f.final},
    ],
    colunas: [
      {titulo:"ID", tipo:"texto", largura:45}, {titulo:"Data", tipo:"data", largura:58},
      {titulo:"Plano de contas", tipo:"texto", largura:103}, {titulo:"Documento", tipo:"texto", largura:84},
      {titulo:"Origem / destino", tipo:"texto", largura:131}, {titulo:"Forma", tipo:"texto", largura:83},
      {titulo:"Conta / Pix", tipo:"texto", largura:83}, {titulo:"Tipo", tipo:"texto", largura:48},
      {titulo:"Valor", tipo:"dinheiro", largura:82}, {titulo:"Saldo", tipo:"saldo", largura:83},
    ],
    linhas: f.linhas.map(m => ({ contabiliza:true, celulas:[m.id, m.data, m.plano, m.documento, m.pessoa, m.forma, m.conta,
      m.valor < 0 ? "Saída" : "Entrada", m.valor, m.saldo] })),
  };
}
