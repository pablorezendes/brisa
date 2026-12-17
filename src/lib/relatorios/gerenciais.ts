import "server-only";
import { notFound } from "next/navigation";
import { acessoAtual } from "../acesso/servidor";
import type { PoliticaAcesso } from "../acesso/politica";
import { operacaoNaRequisicao } from "../consultas/operacao-na-requisicao";
import { consultarResumoRateios } from "../consultas/rateios";
import { filtrarOperacaoVisivel } from "../consultas/unificacao";
import { prisma } from "../db";
import { carregarClassificacoesApresentacao } from "../despesas/classificacao-apresentacao";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { dataValida, formatarDataCurta, hojeISO, mesesEntre } from "../dominio/periodo";
import { mesOperacionalUnificado } from "../unificacao/periodo";
import type { LinhaUnificada } from "../unificacao/tipos";
import { autorizado } from "./catalogo";
import { consultarFluxo } from "./consulta-fluxo";
import { rotuloJanela, type JanelaFluxo } from "./fluxo";
import { catalogoGerenciais } from "./gerenciais-catalogo";
import { rotuloCompetencias } from "./montar";
import type { Relatorio } from "./tipos";

type Coluna = Relatorio["colunas"][number];
type Conteudo = Pick<Relatorio, "resumo" | "filtros" | "colunas" | "linhas">;
type Celulas = Relatorio["linhas"][number]["celulas"];
const col = (titulo: string, largura: number, tipo: Coluna["tipo"] = "texto"): Coluna => ({ titulo, largura, tipo });
const moeda = (titulo: string, largura = 100) => col(titulo, largura, "dinheiro");
const data = (titulo: string, largura = 78) => col(titulo, largura, "data");
const numero = (titulo: string, largura = 64) => col(titulo, largura, "numero");
const valor = (rotulo: string, valor: number | null) => ({ rotulo, valor });
const qtd = (rotulo: string, valor: number) => ({ rotulo, valor, tipo: "numero" as const });
const linha = (...celulas: Celulas) => ({ contabiliza: true, celulas });
const soma = <T,>(itens: T[], extrair: (t: T) => number) => itens.reduce((s, t) => s + extrair(t), 0);
const ordem = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });

// O plano da captura pode trazer a indentação da árvore e entidades HTML.
const entidades = new Map(Object.entries({
  nbsp: " ", amp: "&", quot: '"', apos: "'", ccedil: "ç", atilde: "ã", otilde: "õ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", agrave: "à",
  acirc: "â", ecirc: "ê", ocirc: "ô", uuml: "ü",
}));
function rotulo(s: unknown) {
  if (typeof s !== "string") return "";
  return s.replace(/&([a-z]+);/gi, (original, k: string) => {
    const letra = entidades.get(k.toLowerCase());
    return letra ? (k[0] === k[0].toUpperCase() ? letra.toUpperCase() : letra) : original;
  }).replace(/^(?:\s*-\s+)+/, "").replace(/\s+/g, " ").trim();
}

async function caixa(id: string, janela: JanelaFluxo): Promise<Conteudo> {
  const fluxo = await consultarFluxo(janela);
  if (!fluxo) notFound();
  const porTempo = id === "caixa-diario" || id === "resultado-mensal";
  const conta = id === "caixa-contas", plano = id === "caixa-plano";
  const grupos = Map.groupBy(fluxo.linhas, m => {
    if (porTempo) return id === "caixa-diario" ? m.data : m.data.slice(0, 7);
    if (conta) return m.contaChave;
    return plano ? rotulo(m.plano) || "Sem classificação" : rotulo(m.forma) || "Não informado";
  });
  const resumo = [
    valor("Entradas", fluxo.entradas), valor("Saídas", -fluxo.saidas || 0), valor("Variação", fluxo.variacao),
  ];
  if (porTempo) {
    resumo.unshift(valor("Saldo inicial", fluxo.inicial));
    resumo.push(valor("Saldo final", fluxo.final));
  }
  return {
    filtros: [fluxo.conta, "Movimentos efetivos por data de lançamento", porTempo && fluxo.aviso].filter(Boolean).join(" · "),
    resumo,
    colunas: porTempo
      ? [data(id === "caixa-diario" ? "Dia" : "Mês", 90), numero("Lançamentos", 90), col("Saldo inicial", 125, "saldo"),
        moeda("Entradas"), moeda("Saídas"), moeda("Variação"), col("Saldo final", 125, "saldo")]
      : [col(conta ? "Conta" : plano ? "Plano de contas" : "Meio de pagamento", 300), numero("Lançamentos", 100),
        moeda("Entradas", 130), moeda("Saídas", 130), moeda("Variação", 130)],
    // A ordem cronológica e os saldos são os mesmos do extrato detalhado.
    linhas: [...grupos].map(([chave, itens]) => {
      const entradas = soma(itens, m => Math.max(0, m.valor));
      const saidas = soma(itens, m => Math.min(0, m.valor));
      const primeiro = itens[0];
      if (!porTempo) return linha(conta ? primeiro.conta : chave, itens.length, entradas, saidas, entradas + saidas);
      const abertura = primeiro.saldo == null ? null : primeiro.saldo - primeiro.valor;
      return linha(chave, itens.length, abertura, entradas, saidas, entradas + saidas, itens.at(-1)!.saldo);
    }).sort((a, b) => ordem(String(a.celulas[0]), String(b.celulas[0]))),
  };
}

async function custos(acesso: PoliticaAcesso, meses: Set<string>): Promise<Conteudo> {
  const resumo = await consultarResumoRateios(prisma, acesso, meses.size === 1 ? [...meses][0] : undefined);
  const itens = resumo.custos.filter(c => meses.has(c.competencia))
    .sort((a, b) => ordem(a.competencia, b.competencia) || b.valor - a.valor || ordem(a.empreendimento, b.empreendimento));
  const total = soma(itens, c => c.valor);
  const porMes = new Map([...Map.groupBy(itens, c => c.competencia)].map(([mes, grupo]) => [mes, soma(grupo, c => c.valor)]));
  return {
    filtros: "Parcelas de despesas conferidas por competência. A distribuição dos custos não gera outra saída de caixa.",
    resumo: [qtd("Empreendimentos", new Set(itens.map(c => c.empreendimentoId)).size),
      qtd("Parcelas", soma(itens, c => c.parcelas)), valor("Custo distribuído", total)],
    colunas: [data("Competência", 100), col("Empreendimento", 320), numero("Parcelas", 80),
      moeda("Custo atribuído", 150), col("% do mês", 140, "percentual")],
    linhas: itens.map(c => {
      const mensal = porMes.get(c.competencia);
      return linha(c.competencia, c.empreendimento, c.parcelas, c.valor, mensal ? 100 * c.valor / mensal : null);
    }),
  };
}

function atraso(t: LinhaUnificada, hoje: string) {
  return dataValida(t.vencimento) && t.vencimento < hoje && (t.aberto ?? 0) > 0
    ? Math.round((Date.parse(hoje) - Date.parse(t.vencimento)) / 86_400_000) : 0;
}
function totais(itens: LinhaUnificada[], hoje: string) {
  return {
    devido: soma(itens, t => t.valor ?? 0),
    pago: soma(itens, t => t.pago ?? 0),
    aberto: soma(itens, t => t.aberto ?? 0),
    vencido: soma(itens, t => atraso(t, hoje) ? t.aberto ?? 0 : 0),
  };
}
function direcoes(itens: LinhaUnificada[], hoje: string) {
  return {
    receber: totais(itens.filter(t => t.dominio === "RECEBER"), hoje),
    pagar: totais(itens.filter(t => t.dominio === "PAGAR"), hoje),
  };
}

function competencia(itens: LinhaUnificada[], hoje: string): Conteudo {
  const { receber, pagar } = direcoes(itens, hoje);
  return {
    filtros: "Competências completas · Baixas acumuladas dos títulos até a emissão · Diferença entre cobranças e despesas devidas",
    resumo: [valor("Cobranças", receber.devido), valor("Despesas", pagar.devido), valor("Diferença", receber.devido - pagar.devido),
      valor("Falta receber", receber.aberto), valor("Falta pagar", pagar.aberto)],
    colunas: [data("Competência", 90), moeda("Cobranças"), moeda("Recebido"), moeda("Falta receber"),
      moeda("Despesas"), moeda("Pago"), moeda("Falta pagar"), moeda("Diferença")],
    linhas: [...Map.groupBy(itens, t => mesOperacionalUnificado(t)!)].sort(([a], [b]) => ordem(a, b)).map(([mes, grupo]) => {
      const { receber: r, pagar: p } = direcoes(grupo, hoje);
      return linha(mes, r.devido, r.pago, r.aberto, p.devido, p.pago, p.aberto, r.devido - p.devido);
    }),
  };
}

function categoria(t: LinhaUnificada) {
  return rotulo(t.campos.categoria?.valor) || rotulo(t.campos.plano?.valor) || "Sem classificação";
}

async function agrupados(id: string, itens: LinhaUnificada[], hoje: string, perfil: string): Promise<Conteudo> {
  const pagar = id === "pagar-fornecedores" || id === "despesas-categorias";
  const porCategoria = id.endsWith("-categorias");
  const locais = id === "despesas-categorias" ? await carregarClassificacoesApresentacao(prisma, itens, perfil) : null;
  const nome = (t: LinhaUnificada) => porCategoria ? locais?.get(t.chave)?.categoria || categoria(t) : t.titulo;
  const grupos = Map.groupBy(itens, t => {
    if (porCategoria) return nome(t);
    // Nomes iguais não identificam uma única pessoa. O documento local serve apenas como chave interna.
    const doc = String(t.campos.documentoFornecedor?.valor ?? "").replace(/\D/g, "");
    return t.pessoaChave || (doc.length === 11 || doc.length === 14 ? "doc-" + doc : t.chave);
  });
  const total = totais(itens, hoje);
  const baixado = pagar ? "Pago" : "Recebido";
  return {
    filtros: "Competências completas · Saldos atuais · " + (porCategoria
      ? "Categoria do Brisa ou plano de origem quando não classificado"
      : "Agrupamento por cadastro ou documento. Sem identificação, cada título fica separado."),
    resumo: [qtd("Títulos", itens.length), valor("Devido", total.devido), valor(baixado, total.pago),
      valor("Em aberto", total.aberto), valor("Vencido", total.vencido)],
    colunas: [col(porCategoria ? "Categoria" : pagar ? "Fornecedor" : "Cliente", 260), numero("Títulos", 60),
      moeda("Devido"), moeda(baixado), moeda("Em aberto"), moeda("Vencido"), col("% do devido", 70, "percentual")],
    linhas: [...grupos.values()].map(grupo => {
      const v = totais(grupo, hoje);
      return linha(nome(grupo[0]), grupo.length, v.devido, v.pago, v.aberto, v.vencido,
        total.devido ? 100 * v.devido / total.devido : null);
    }).sort((a, b) => Number(b.celulas[2]) - Number(a.celulas[2]) || ordem(String(a.celulas[0]), String(b.celulas[0]))),
  };
}

function faixas(itens: LinhaUnificada[], hoje: string): Conteudo {
  const total = totais(itens, hoje);
  const faixas = [[7, "1 a 7 dias"], [15, "8 a 15 dias"], [30, "16 a 30 dias"],
    [60, "31 a 60 dias"], [90, "61 a 90 dias"], [Infinity, "Mais de 90 dias"]] as const;
  const grupos = Map.groupBy(itens, t => faixas.find(([fim]) => atraso(t, hoje) <= fim)![1]);
  return {
    filtros: "Contas a receber com saldo e vencimento anterior a hoje. O percentual considera apenas o saldo vencido.",
    resumo: [qtd("Títulos vencidos", itens.length), valor("Saldo vencido", total.vencido),
      valor("Mais de 30 dias", soma(itens, t => atraso(t, hoje) > 30 ? t.aberto ?? 0 : 0))],
    colunas: [col("Atraso", 210), numero("Títulos", 70), moeda("Devido", 130), moeda("Recebido", 130),
      moeda("Saldo vencido", 140), col("% do saldo", 110, "percentual")],
    linhas: faixas.flatMap(([, nome]) => {
      const grupo = grupos.get(nome);
      if (!grupo) return [];
      const v = totais(grupo, hoje);
      return [linha(nome, grupo.length, v.devido, v.pago, v.vencido, total.vencido ? 100 * v.vencido / total.vencido : null)];
    }),
  };
}


function previsao(itens: LinhaUnificada[], hoje: string): Conteudo {
  const { receber, pagar } = direcoes(itens, hoje);
  let acumulado = 0;
  return {
    filtros: "Saldos atuais por vencimento · A projeção parte de zero e não inclui o saldo bancário nem contas sem data.",
    resumo: [qtd("Títulos", itens.length), valor("A receber", receber.aberto), valor("A pagar", pagar.aberto),
      valor("Variação prevista", receber.aberto - pagar.aberto)],
    colunas: [data("Vencimento", 105), col("Situação", 105), numero("Títulos", 70), moeda("A receber", 120), moeda("A pagar", 120),
      moeda("Variação", 125), col("Variação acum.", 145, "saldo")],
    linhas: [...Map.groupBy(itens, t => t.vencimento!)].sort(([a], [b]) => ordem(a, b)).map(([dia, grupo]) => {
      const { receber: r, pagar: p } = direcoes(grupo, hoje);
      const liquido = r.aberto - p.aberto;
      acumulado += liquido;
      return linha(dia, dia < hoje ? "Vencido" : dia === hoje ? "Hoje" : "A vencer", grupo.length,
        r.aberto, p.aberto, liquido, acumulado);
    }),
  };
}

async function detalhar(id: string, itens: LinhaUnificada[], hoje: string): Promise<Conteudo> {
  // Buscar apenas as referências dos títulos visíveis, sem transportar o cadastro no relatório.
  const ids = itens.filter(t => t.origem === "WIDESYS").map(t => t.origemId);
  const refs = ids.length ? await prisma.tituloFinanceiroLegado.findMany({
    where: { origem: "WIDESYS", id: { in: ids } }, select: { id: true, legadoId: true },
  }) : [];
  const referencias = new Map(refs.map(r => [r.id, r.legadoId]));
  const origem = (t: LinhaUnificada) => t.origem === "WIDESYS"
    ? "Widesys " + (referencias.get(t.origemId) ?? "") : "Brisa " + t.origemId.slice(0, 8);

  const quitados = id === "titulos-quitados", semData = id === "sem-vencimento";
  const dataBase = (t: LinhaUnificada) => (quitados ? t.data : semData ? mesOperacionalUnificado(t) : t.vencimento) ?? "";
  itens.sort((a, b) => ordem(dataBase(a), dataBase(b)) || ordem(a.titulo, b.titulo) || ordem(a.chave, b.chave));

  if (id === "inadimplencia" || id === "pagamentos-vencidos") {
    const pagar = id === "pagamentos-vencidos";
    const v = totais(itens, hoje);
    return {
      filtros: "Saldos em aberto com vencimento anterior a hoje, do mais antigo ao mais recente.",
      resumo: [qtd("Títulos", itens.length), valor("Devido", v.devido), valor(pagar ? "Pago" : "Recebido", v.pago),
        valor("Saldo vencido", v.vencido)],
      colunas: [col("Origem / ID", 85), col(pagar ? "Fornecedor" : "Cliente", 155), col("Descrição", 145),
        data("Vencimento", 75), numero("Dias", 45), moeda("Devido", 95), moeda(pagar ? "Pago" : "Recebido", 95), moeda("Vencido", 95)],
      linhas: itens.map(t => linha(origem(t), t.titulo, rotulo(t.descricao), t.vencimento!, atraso(t, hoje),
        t.valor ?? null, t.pago ?? null, t.aberto ?? null)),
    };
  }

  const { receber, pagar } = direcoes(itens, hoje);
  const exibirBaixas = quitados || id === "titulos-parciais";
  return {
    filtros: quitados ? "Quitados pela última baixa · Valores acumulados por título, inclusive baixas anteriores ao período."
      : semData ? "Títulos em aberto sem data de vencimento válida em toda a carteira."
        : "Por vencimento · Saldos atuais" + (exibirBaixas ? " · Baixas acumuladas até a emissão" : ""),
    resumo: [qtd("Títulos", itens.length),
      ...exibirBaixas ? [valor("Recebido", receber.pago), valor("Pago", pagar.pago)] : [],
      ...quitados ? [] : [valor("A receber", receber.aberto), valor("A pagar", pagar.aberto)]],
    colunas: [col("Origem / ID", 85), data(semData ? "Competência" : "Vencimento", 80), col("Tipo", 60),
      col("Cliente ou fornecedor", 140), col("Descrição", 125),
      ...exibirBaixas ? [data("Última baixa", 80), moeda("Recebido", 90), moeda("Pago", 90)] : [],
      ...quitados ? [] : [moeda("A receber", 90), moeda("A pagar", 90)]],
    linhas: itens.map(t => {
      const entrada = t.dominio === "RECEBER";
      return linha(origem(t), semData ? mesOperacionalUnificado(t) : t.vencimento ?? null, entrada ? "Receber" : "Pagar",
        t.titulo, rotulo(t.descricao),
        ...exibirBaixas ? [t.data ?? null, entrada ? t.pago ?? null : null, entrada ? null : t.pago ?? null] : [],
        ...quitados ? [] : [entrada ? t.aberto ?? null : null, entrada ? null : t.aberto ?? null]);
    }),
  };
}

async function titulos(id: string, grupo: string, janela: JanelaFluxo, meses: Set<string>, hoje: string, perfil: string): Promise<Conteudo> {
  const dominio = grupo === "Cobranças" ? "RECEBER" : grupo === "Despesas" ? "PAGAR" : undefined;
  const visiveis = filtrarOperacaoVisivel(await operacaoNaRequisicao(dominio), perfil);
  const noPeriodo = (dia: string | null | undefined) => dataValida(dia) && dia >= janela.de && dia <= janela.ate;
  // A projeção já incorpora as baixas do Brisa e da origem. Nunca acrescentar movimentos ou baixas aos títulos.
  const selecionados = new Map<string, LinhaUnificada>();
  for (const t of visiveis.linhas) {
    if (dominio ? t.dominio !== dominio : t.dominio !== "PAGAR" && t.dominio !== "RECEBER") continue;
    if (t.estado !== "ATIVO" || !t.contabiliza || t.cancelado || t.informativo) continue;
    if (perfil !== "ADMINISTRADOR" && contemComissaoRestrita([t.titulo, rotulo(t.descricao), categoria(t)])) continue;
    const aberto = (t.aberto ?? 0) > 0, baixado = (t.pago ?? 0) > 0;
    let incluir: boolean;
    switch (id) {
      case "inadimplencia":
      case "pagamentos-vencidos":
      case "atraso-faixas": incluir = atraso(t, hoje) > 0; break;
      case "agenda-vencimentos":
      case "previsao-caixa": incluir = aberto && noPeriodo(t.vencimento); break;
      case "titulos-parciais": incluir = aberto && baixado && noPeriodo(t.vencimento); break;
      case "titulos-quitados": incluir = t.aberto === 0 && baixado && noPeriodo(t.data); break;
      case "sem-vencimento": incluir = aberto && !dataValida(t.vencimento); break;
      default: incluir = meses.has(mesOperacionalUnificado(t) ?? "");
    }
    if (incluir) selecionados.set(t.chave, t);
  }
  const itens = [...selecionados.values()];
  switch (id) {
    case "titulos-competencia": return competencia(itens, hoje);
    case "atraso-faixas": return faixas(itens, hoje);
    case "previsao-caixa": return previsao(itens, hoje);
    case "receber-clientes":
    case "pagar-fornecedores":
    case "despesas-categorias":
    case "receitas-categorias": return agrupados(id, itens, hoje, perfil);
    default: return detalhar(id, itens, hoje);
  }
}

export async function relatorioGerencial(id: string, janela: JanelaFluxo): Promise<Relatorio> {
  const modelo = catalogoGerenciais.find(m => m.id === id);
  const acesso = await acessoAtual();
  if (!modelo || !autorizado(acesso, modelo)) notFound();

  const hoje = hojeISO();
  if (modelo.modo !== "atual" && (!dataValida(janela.de) || !dataValida(janela.ate) || janela.de > janela.ate)) notFound();
  const meses = new Set(modelo.modo === "mensal" ? mesesEntre(janela.de.slice(0, 7), janela.ate.slice(0, 7)) : []);
  const periodo = modelo.modo === "atual" ? "Posição em " + formatarDataCurta(hoje)
    : modelo.modo === "mensal" ? rotuloCompetencias([...meses]) : rotuloJanela(janela);

  const conteudo = modelo.grupo === "Caixa" ? await caixa(id, janela)
    : id === "custos-rateados" ? await custos(acesso, meses)
      : await titulos(id, modelo.grupo, janela, meses, hoje, acesso.perfil);
  const emitidoEm = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
  }).format(new Date());
  return { secao: modelo.grupo, titulo: modelo.titulo, emitidoEm, periodo, ...conteudo };
}
