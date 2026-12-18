import "server-only";
import { acessoOperacionalGlobal, pode } from "@/lib/acesso/politica";
import { acessoAtual } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { identificarEmpreendimento, planoContrato } from "@/lib/comissoes/empreendimento-widesys";
import { empreendimentosAtivos } from "@/lib/comissoes/regras";
import { chaveFonte } from "@/lib/unificacao/fontes";
import { operacaoNaRequisicao } from "@/lib/consultas/operacao-na-requisicao";
import { filtrarOperacaoVisivel } from "@/lib/consultas/unificacao";
import { contemComissaoRestrita } from "@/lib/despesas/sigilo";
import { dataValida, formatarDataCurta, rotulosCompetencias, type Periodo } from "@/lib/dominio/periodo";
import { lerCarteira, type Carteira } from "@/lib/relatorios/carteira-dados";
import { consolidarExecutivo } from "@/lib/unificacao/executivo-consolidado";
import { dataIntervaloFinanceiro } from "@/lib/unificacao/periodo";
import { integraFinanceiro } from "@/lib/unificacao/projecao-widesys";
import type { FonteUnificacao, LinhaUnificada } from "@/lib/unificacao/tipos";
import type { Destaque, Formato, Indicador, Unidade } from "./tipos";

type Operacao = Awaited<ReturnType<typeof operacaoNaRequisicao>>;
const destaque = (nome: string, valor: number | null, unidade: Unidade = "brl"): Destaque => ({ nome, valor, unidade });
const quantidade = (nome: string, valor: number) => destaque(nome, valor, "numero");
const percentual = (parte: number, total: number) => total > 0 ? 100 * parte / total : null;
const media = (valor: number, n: number) => n > 0 ? Math.round(valor / n) : null;
const ponto = (nome: string, ...valores: (number | null)[]) => ({ nome, valores });
const proporcao: Formato[] = ["rosca", "pizza", "barras", "tabela"];

// O filtro público deve ser aplicado mesmo na apresentação de um administrador.
// Marcar antes de filtrar também remove os movimentos vinculados às rubricas antigas.
function proteger<T extends FonteUnificacao>(f: T): T {
  if (f.restrito || !["RECEBER", "PAGAR", "MOVIMENTO"].includes(f.dominio)) return f;
  const campos = ["categoria", "plano", "categoriaDespesa"].map(k => String(f.campos[k]?.valor ?? ""));
  return contemComissaoRestrita([f.titulo, f.descricao, ...campos]) ? { ...f, restrito: true } : f;
}

function linhasParaApresentacao(operacao: Operacao) {
  const { linhas } = filtrarOperacaoVisivel({
    ...operacao, fontes: operacao.fontes.map(proteger), linhas: operacao.linhas.map(proteger),
  }, "SOCIO");
  return linhas;
}

function intervalo(nome: string) {
  return { nome, entradas: 0, saidas: 0, devido: 0, recebido: 0, despesas: 0, pago: 0, aReceber: 0, aPagar: 0,
    cobrancas: 0, contas: 0, comRecebimento: 0, acumulado: 0 };
}

// O recorte mensal segue o Executivo. Em um único mês o eixo mostra os dias
// ou grupos de sete dias a partir da data inicial, incluindo a última fração.
function evolucao(linhas: LinhaUnificada[], periodo: Periodo, hoje: string) {
  const mensal = periodo.meses.length > 1;
  const primeiro = Number(periodo.de.slice(-2));
  const ultimo = Number(periodo.ate.slice(-2));
  const passo = ultimo - primeiro < 10 ? 1 : 7;
  const nomes = mensal ? rotulosCompetencias(periodo.meses)
    : Array.from({ length: Math.ceil((ultimo - primeiro + 1) / passo) }, (_, i) => {
      const de = primeiro + i * passo;
      const ate = Math.min(ultimo, de + passo - 1);
      return de === ate ? String(de).padStart(2, "0") : de + "–" + ate;
    });
  const serie = nomes.map(intervalo);
  const indices = new Map(periodo.meses.map((mes, indice) => [mes, indice]));
  let comRecebimento = 0;
  let pagamentosVencidos = 0;
  for (const l of linhas) {
    if (!l.contabiliza || !integraFinanceiro(l)) continue;
    const data = dataIntervaloFinanceiro(l);
    if (!data || data < periodo.de || data > periodo.ate) continue;
    const indice = mensal ? indices.get(data.slice(0, 7)) : Math.floor((Number(data.slice(-2)) - primeiro) / passo);
    if (indice === undefined) continue;
    const m = serie[indice];
    const valor = l.valor ?? 0;
    if (l.dominio === "MOVIMENTO") {
      if (l.natureza === "ENTRADA") m.entradas += valor;
      if (l.natureza === "SAIDA") m.saidas += valor;
    } else if (l.dominio === "RECEBER") {
      m.devido += valor;
      m.recebido += l.pago ?? 0;
      m.aReceber += l.aberto ?? 0;
      m.cobrancas++;
      if ((l.pago ?? 0) > 0) { m.comRecebimento++; comRecebimento++; }
    } else if (l.dominio === "PAGAR") {
      m.despesas += valor;
      m.pago += l.pago ?? 0;
      m.aPagar += l.aberto ?? 0;
      m.contas++;
      if (dataValida(l.vencimento) && l.vencimento < hoje) pagamentosVencidos += l.aberto ?? 0;
    }
  }
  let acumulado = 0;
  for (const m of serie) {
    acumulado += m.entradas - m.saidas;
    m.acumulado = acumulado;
  }
  return { serie, comRecebimento, pagamentosVencidos };
}

function distribuicao(grupos: { nome: string; valor: number }[]) {
  const lista = grupos.filter(g => g.valor > 0).sort((a, b) => b.valor - a.valor || a.nome.localeCompare(b.nome, "pt-BR"));
  const visiveis = lista.length > 6 ? lista.slice(0, 5) : lista;
  const pontos = visiveis.map(g => ponto(g.nome, g.valor));
  if (lista.length > 6) pontos.push(ponto("Outros", lista.slice(5).reduce((s, g) => s + g.valor, 0)));
  return pontos;
}

function rotuloSeguro(nome: string) {
  return !!nome.trim() && !contemComissaoRestrita(nome) && !/@|https?:|(?:\d[.\/\s()-]*){8}/i.test(nome);
}

// O Widesys também identifica o empreendimento no plano de aluguel. A
// correspondência é por título, apenas na falta de um grupo no imóvel.
// Só o nome cadastrado de um destino inequívoco pode aparecer no slide.
async function gruposDeAluguel() {
  const [ativos, contratos] = await Promise.all([
    empreendimentosAtivos(prisma),
    prisma.contratoLegado.findMany({
      where: { origem: "WIDESYS", statusImportacao: { in: ["STAGING", "RECONCILIADO", "PROMOVIDO"] } },
      select: { id: true, snapshot: true },
    }),
  ]);
  const planos = new Map(contratos.map(c => [chaveFonte("WIDESYS", "CONTRATO", c.id), planoContrato(c.snapshot)]));
  const nomes = new Map(ativos.map(e => [e.id, e.nome]));
  return (titulo: LinhaUnificada, imovel?: LinhaUnificada) => {
    if (titulo.origem !== "WIDESYS" || !titulo.pago || !titulo.campos.plano?.valor) return;
    if (titulo.imovelChave && !imovel || titulo.contratoChave && !planos.has(titulo.contratoChave)) return;
    const plano = titulo.contratoChave ? planos.get(titulo.contratoChave) : null;
    const unidade = imovel ? {
      nome: String(imovel.campos.nome?.valor ?? ""), tipo: String(imovel.campos.tipo?.valor ?? ""), empreendimentoNome: null,
    } : null;
    const grupo = identificarEmpreendimento(String(titulo.campos.plano.valor), unidade, ativos, plano ?? null);
    return grupo.id ? nomes.get(grupo.id) : undefined;
  };
}

function indicadoresFinanceiros(operacao: Operacao, periodo: Periodo, hoje: string, caixa: boolean, financeiro: boolean,
  localizarGrupo?: Awaited<ReturnType<typeof gruposDeAluguel>>) {
  const linhas = linhasParaApresentacao(operacao);
  const c = consolidarExecutivo(linhas, periodo.meses, periodo.meses, hoje, periodo, localizarGrupo);
  const { serie, comRecebimento, pagamentosVencidos } = evolucao(linhas, periodo, hoje);
  const rotulo = formatarDataCurta(periodo.de) + " a " + formatarDataCurta(periodo.ate);
  const lista: Indicador[] = [];
  function temporal(id: string, grupo: string, titulo: string, criterio: string, destaques: Destaque[], unidade: Unidade,
    series: string[], extrair: (m: typeof serie[number]) => (number | null)[], vazio: boolean, formatos: Formato[]) {
    lista.push({ id, grupo, titulo, criterio, periodo: rotulo, destaques, unidade, series, vazio,
      formatos: serie.length === 1 ? ["colunas", "tabela"] : [...formatos, "tabela"],
      pontos: serie.map(m => ponto(m.nome, ...extrair(m))) });
  }
  if (caixa) {
    temporal("fluxo", "Caixa", "Fluxo de caixa", "Entradas e saídas pela data do movimento. Transferências internas ficam de fora.",
      [destaque("Resultado do período", c.saldoCaixa), destaque("Entradas", c.caixaReceita), destaque("Saídas", c.caixaDespesa)],
      "brl", ["Entradas", "Saídas"], m => [m.entradas, m.saidas], !c.temCaixa, ["area", "colunas", "linhas", "misto"]);
    const valores = serie.map(m => m.acumulado);
    temporal("saldo", "Caixa", "Resultado acumulado", "Diferença acumulada entre entradas e saídas a partir de zero. Saldo inicial excluído.",
      [destaque("Resultado final", c.saldoCaixa), destaque("Maior acumulado", Math.max(...valores)), destaque("Menor acumulado", Math.min(...valores))],
      "brl", ["Acumulado"], m => [m.acumulado], !c.temCaixa, ["linhas", "colunas", "area"]);
  }
  if (!financeiro) return lista;
  const semCobrancas = c.titulosReceber === 0;
  const semContas = c.titulosPagar === 0;
  const taxa = destaque("Taxa de recebimento", percentual(c.recebido, c.devido), "percentual");
  const vencidos = c.pendentes.filter(p => (p.diasAtraso ?? 0) > 0);
  const faixas = [0, 0, 0, 0];
  for (const p of vencidos) {
    const dias = p.diasAtraso!;
    faixas[dias <= 30 ? 0 : dias <= 60 ? 1 : dias <= 90 ? 2 : 3] += p.saldoAberto;
  }
  const vencido = faixas.reduce((s, v) => s + v, 0);
  temporal("recebimentos", "Recebimentos", "Cobrado e recebido", "Cobranças por vencimento no período. Recebido inclui todas as baixas desses títulos.",
    [destaque("Recebido", c.recebido), destaque("Cobrado", c.devido), taxa],
    "brl", ["Cobrado", "Recebido"], m => [m.devido, m.recebido], semCobrancas, ["colunas", "linhas", "area", "misto"]);
  temporal("pagamentos", "Pagamentos", "Despesas e pagamentos", "Despesas por vencimento no período. Pago inclui todas as baixas desses títulos.",
    [destaque("Pago", c.despesaPaga), destaque("Despesas", c.despesa), destaque("A pagar", c.despesaAberta)],
    "brl", ["Despesas", "Pago"], m => [m.despesas, m.pago], semContas, ["misto", "colunas", "linhas", "area"]);
  lista.push({
    id: "atrasos", grupo: "Recebimentos", titulo: "Atrasos por faixa", periodo: rotulo,
    criterio: "Saldo atual de cobranças vencidas no período. Dias em atraso em " + formatarDataCurta(hoje) + ".",
    destaques: [destaque("Total vencido", vencido), quantidade("Cobranças", vencidos.length), destaque("Mais de 90 dias", faixas[3])],
    unidade: "brl", series: ["Vencido"], formatos: ["barras", "rosca", "pizza", "tabela"], vazio: !vencidos.length,
    pontos: ["1 a 30 dias", "31 a 60 dias", "61 a 90 dias", "Mais de 90 dias"].map((nome, i) => ponto(nome, faixas[i])),
  });
  const identificados = c.porEmp.filter(e => e.recebido > 0 && e.nome !== "Sem empreendimento identificado" && rotuloSeguro(e.nome));
  const totalIdentificado = identificados.reduce((s, e) => s + e.recebido, 0);
  const semVinculo = c.recebido - totalIdentificado;
  lista.push({
    id: "empreendimentos", grupo: "Recebimentos", titulo: "Recebido por empreendimento", periodo: rotulo,
    criterio: "Recebimentos por imóvel ou plano de aluguel identificado. Valores sem vínculo ficam fora do gráfico.",
    destaques: [destaque("Recebido identificado", totalIdentificado), quantidade("Empreendimentos", identificados.length),
      destaque("Sem vínculo", semVinculo)],
    unidade: "brl", series: ["Recebido"], formatos: ["barras", "rosca", "pizza", "tabela"], vazio: !identificados.length,
    pontos: distribuicao(identificados.map(e => ({ nome: e.nome, valor: e.recebido }))),
  });
  temporal("taxa", "Recebimentos", "Taxa de recebimento", "Recebido dividido pelo cobrado. Intervalos sem cobrança ficam sem percentual.",
    [taxa, destaque("Recebido", c.recebido), destaque("Cobrado", c.devido)], "percentual", ["Recebimento"],
    m => [percentual(m.recebido, m.devido)], c.devido <= 0, ["linhas", "area", "colunas"]);
  temporal("ticket", "Recebimentos", "Valor médio recebido", "Total recebido dividido pelo número de títulos com recebimento, inclusive os parciais.",
    [destaque("Média por título", media(c.recebido, comRecebimento)), quantidade("Títulos", comRecebimento), destaque("Recebido", c.recebido)],
    "brl", ["Valor médio"], m => [media(m.recebido, m.comRecebimento)], comRecebimento === 0, ["colunas", "linhas", "area"]);
  temporal("pendencias", "Títulos", "Saldos em aberto", "Valores que ainda faltam receber e pagar nos títulos com vencimento no período.",
    [destaque("Diferença em aberto", c.inadValor - c.despesaAberta), destaque("A receber", c.inadValor), destaque("A pagar", c.despesaAberta)],
    "brl", ["A receber", "A pagar"], m => [m.aReceber, m.aPagar], !c.inadValor && !c.despesaAberta, ["colunas", "linhas", "misto", "area"]);
  temporal("titulos", "Títulos", "Volume de lançamentos", "Quantidade de títulos por vencimento. Cada título conta uma vez, mesmo com várias baixas.",
    [quantidade("Total de títulos", c.titulosReceber + c.titulosPagar), quantidade("Cobranças", c.titulosReceber), quantidade("Despesas", c.titulosPagar)],
    "numero", ["Cobranças", "Despesas"], m => [m.cobrancas, m.contas], semCobrancas && semContas, ["empilhado", "colunas", "linhas", "misto"]);
  lista.push({
    id: "recebiveis", grupo: "Recebimentos", titulo: "Situação das cobranças", periodo: rotulo,
    criterio: "Saldos dos títulos do período. O atraso começa no dia seguinte ao vencimento.",
    destaques: [destaque("A receber", c.inadValor), destaque("Vencido", vencido), quantidade("Cobranças abertas", c.inadQtde)],
    unidade: "brl", series: ["Valor"], formatos: proporcao, vazio: !c.recebido && !c.inadValor,
    pontos: [ponto("Recebido", c.recebido), ponto("Vencido", vencido), ponto("Demais saldos", c.inadValor - vencido)],
  }, {
    id: "obrigacoes", grupo: "Pagamentos", titulo: "Situação das despesas", periodo: rotulo,
    criterio: "Pagamentos e saldo atual das despesas do período, separados pela situação no vencimento.",
    destaques: [destaque("A pagar", c.despesaAberta), destaque("Vencido", pagamentosVencidos), destaque("Pago", c.despesaPaga)],
    unidade: "brl", series: ["Valor"], formatos: ["pizza", "rosca", "barras", "tabela"], vazio: !c.despesaPaga && !c.despesaAberta,
    pontos: [ponto("Pago", c.despesaPaga), ponto("Vencido", pagamentosVencidos), ponto("Demais saldos", c.despesaAberta - pagamentosVencidos)],
  });
  return lista;
}

function indicadoresCarteira(carteira: Carteira, hoje: string): Indicador[] {
  const periodo = "Posição em " + formatarDataCurta(hoje);
  const ativos = carteira.locacoes.filter(c => c.vigente);
  const faixas = [0, 0, 0, 0, 0];
  for (const c of ativos) {
    const dias = c.fim ? (Date.parse(c.fim) - Date.parse(hoje)) / 86400000 : null;
    faixas[dias === null ? 4 : dias <= 30 ? 0 : dias <= 60 ? 1 : dias <= 90 ? 2 : 3]++;
  }

  let ocupados = 0;
  const tipos = new Map<string, number>();
  for (const imovel of carteira.inventario) {
    if (imovel.contratos > 0) ocupados++;
    const tipo = imovel.tipo && rotuloSeguro(imovel.tipo) ? imovel.tipo : "Sem tipo";
    tipos.set(tipo, (tipos.get(tipo) ?? 0) + 1);
  }
  const total = carteira.inventario.length;
  return [{
    id: "ocupacao", grupo: "Carteira", titulo: "Ocupação dos imóveis", periodo,
    criterio: "Cada imóvel com contrato vigente conta uma vez, mesmo quando há mais de um contrato.",
    destaques: [destaque("Ocupação", percentual(ocupados, total), "percentual"), quantidade("Com contrato", ocupados),
      quantidade("Sem contrato", total - ocupados)],
    unidade: "numero", series: ["Imóveis"], formatos: proporcao, vazio: !total,
    pontos: [ponto("Com contrato", ocupados), ponto("Sem contrato", total - ocupados)],
  }, {
    id: "contratos", grupo: "Carteira", titulo: "Término dos contratos", periodo,
    criterio: "Prazo restante dos contratos vigentes, em dias corridos a partir da posição atual.",
    destaques: [quantidade("Terminam em até 90 dias", faixas[0] + faixas[1] + faixas[2]),
      quantidade("Em até 30 dias", faixas[0]), quantidade("Vigentes", ativos.length)],
    unidade: "numero", series: ["Contratos"], formatos: ["barras", "rosca", "pizza", "tabela"], vazio: !ativos.length,
    pontos: ["Até 30 dias", "31 a 60 dias", "61 a 90 dias", "Mais de 90 dias", "Sem data final"].map((nome, i) => ponto(nome, faixas[i])),
  }, {
    id: "imoveis", grupo: "Carteira", titulo: "Composição da carteira", periodo,
    criterio: "Quantidade de imóveis por tipo cadastrado. Grupos menores são reunidos em Outros.",
    destaques: [quantidade("Total de imóveis", total), quantidade("Tipos identificados", tipos.size - Number(tipos.has("Sem tipo"))),
      quantidade("Sem tipo", tipos.get("Sem tipo") ?? 0)],
    unidade: "numero", series: ["Imóveis"], formatos: ["pizza", "rosca", "barras", "tabela"], vazio: !total,
    pontos: distribuicao([...tipos].map(([nome, valor]) => ({ nome, valor }))),
  }];
}

/** As leituras são globais, sem consultas por mês, título ou imóvel.
 * O cliente só recebe a projeção agregada da apresentação. */
export async function consultarIndicadores(periodo: Periodo, hoje: string): Promise<Indicador[]> {
  const acesso = await acessoAtual();
  if (!acessoOperacionalGlobal(acesso) || !pode(acesso, "painel.ver")) return [];
  const caixa = pode(acesso, "caixa.ver");
  const financeiro = pode(acesso, "financeiro.ver");
  const carteira = pode(acesso, "cadastros.ver") && pode(acesso, "contratos.ver") && pode(acesso, "carteira.ver");
  const [operacao, dadosCarteira, localizarGrupo] = await Promise.all([
    financeiro || caixa ? operacaoNaRequisicao() : null,
    carteira ? lerCarteira(hoje) : null,
    carteira && financeiro ? gruposDeAluguel() : undefined,
  ]);
  const gerenciais = operacao ? indicadoresFinanceiros(operacao, periodo, hoje, caixa, financeiro, localizarGrupo) : [];
  const patrimoniais = dadosCarteira ? indicadoresCarteira(dadosCarteira, hoje) : [];
  const principais = ["fluxo", "recebimentos", "pagamentos", "atrasos", "empreendimentos", "ocupacao"];
  const todos = [...gerenciais, ...patrimoniais];
  return [...principais.flatMap(id => todos.filter(i => i.id === id)), ...todos.filter(i => !principais.includes(i.id))];
}
