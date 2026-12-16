// npx tsx scripts/verificar-saldos-widesys.ts --banco /data/brisa.db \
//   --diretorio /app/data/legacy-widesys/operacao --de 2026-11-18 --ate 2026-12-16
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
// @ts-expect-error A versão de @types/node do projeto antecede o SQLite do Node 24.
import { DatabaseSync } from "node:sqlite";
import { carregarPlanoOperacaoWidesys, ErroImportacaoOperacaoWidesys, type RegistroOperacaoPlanejado } from "../src/lib/importacao/operacao-widesys";
import { carregarPlanoCatalogosWidesys } from "../src/lib/importacao/catalogos-widesys";
import { saldoInicialWidesys } from "../src/lib/dominio/saldos-widesys";
import { chaveFonte, derivarFontesUnificacao, type DadosFontesUnificacao } from "../src/lib/unificacao/fontes";
import { filtrarFontesGovernadas } from "../src/lib/governanca/filtros";
import { projetarFinanceiroWidesys } from "../src/lib/unificacao/projecao-widesys";
import { apurarBaixasWidesysLocais } from "../src/lib/unificacao/recebimentos-widesys-locais";

type Financeiro = Exclude<RegistroOperacaoPlanejado, { escopo: "CONTRATO" | "CONTRATO_PARTE" }>;
type Gravado = Financeiro & { id: string };
type Escopo = Financeiro["escopo"];
type Conta = { legadoId: string; status: string; snapshot: string };
const escopos = ["TITULO_RECEBER", "TITULO_PAGAR", "BAIXA_RECEBER", "BAIXA_PAGAR", "MOVIMENTO"] as const;
const identidade = (r: { escopo: string; legadoId: string }) => r.escopo + ":" + r.legadoId;
const data = (r: Financeiro) => "vencimento" in r ? r.vencimento : "dataPagamento" in r ? r.dataPagamento : r.dataMovimento;
const conta = (r: Financeiro) => r.contaBancariaLegadoId ? "id:" + r.contaBancariaLegadoId
  : r.contaBancariaRotulo ? "rotulo:" + r.contaBancariaRotulo : "";

function dataValida(dia?: string): dia is string {
  return !!dia && /^\d{4}-\d{2}-\d{2}$/.test(dia) && Number.isFinite(Date.parse(dia))
    && new Date(dia).toISOString().slice(0, 10) === dia;
}

export function lerBanco(arquivo: string) {
  const db = new DatabaseSync(arquivo, { readOnly: true });
  try {
    db.exec("BEGIN");
    const lote = db.prepare(`SELECT capturaId, manifestoHash, status, totalEsperado, totalProcessado
      FROM ImportacaoLegadoLote WHERE origem='WIDESYS' ORDER BY capturadoEm DESC LIMIT 1`).get();
    const comum = "id, legadoId, escopo, natureza, statusImportacao, quarentenaMotivo, snapshotHash, contaBancariaLegadoId, contaBancariaRotulo";
    const titulos = db.prepare(`SELECT ${comum}, vencimento, pagamento, emissao, competencia, pessoaLegadoId,
      contratoLegadoId, tipoCobrancaRotulo, planoContaRotulo, numeroDocumento, parcela, valorOriginal,
      valorDevido, valorPago, valorAberto, juros, multa, desconto, situacaoNormalizada
      FROM TituloFinanceiroLegado WHERE origem='WIDESYS'`).all();
    const baixas = db.prepare(`SELECT ${comum}, tituloEscopo, tituloLegadoId, movimentoLegadoId, forma,
      valor, dataPagamento, estornada, importadoEm FROM BaixaFinanceiraLegado WHERE origem='WIDESYS'`).all();
    const movimentos = db.prepare(`SELECT ${comum}, tituloEscopo, tituloLegadoId, descricao, planoContaRotulo,
      competencia, documento, dataMovimento, valor, importadoEm FROM MovimentoFinanceiroLegado WHERE origem='WIDESYS'`).all();
    for (const b of baixas) b.estornada = !!b.estornada;
    for (const r of [...baixas, ...movimentos]) r.importadoEm = new Date(r.importadoEm);
    const locais = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='RecebimentoWidesysLocal'").get()
      ? db.prepare(`SELECT id, tituloId, lancamentoCaixaId, valor, dataPagamento, via, criadoEm,
          valorDevidoOrigemNaBaixa, valorPagoOrigemNaBaixa, valorAbertoOrigemNaBaixa, restrito FROM RecebimentoWidesysLocal`).all() : [];
    for (const l of locais) {
      l.criadoEm = new Date(l.criadoEm);
      l.restrito = !!l.restrito;
    }
    // Somente os movimentos vinculados a baixas locais de títulos importados.
    const caixa = locais.length ? db.prepare(`SELECT c.id, c.mesReferencia, c.centroCusto, c.tipo, c.data, c.valor,
      c.criadoManualBrisa, c.recebimentoManualId, c.caixaOrigem, c.categoria, c.descricao, c.cliente, c.local
      FROM LancamentoCaixa c JOIN RecebimentoWidesysLocal b ON b.lancamentoCaixaId = c.id`).all() : [];
    for (const c of caixa) {
      c.criadoManualBrisa = !!c.criadoManualBrisa;
      c.importacoesPlanilha = [];
    }
    const governados = db.prepare("SELECT tipo, origemId, status FROM RecursoGovernado WHERE status <> 'ATIVO'").all();
    const contas: Conta[] = db.prepare(`SELECT legadoId, status, snapshot FROM CatalogoLegadoRegistro
      WHERE origem='WIDESYS' AND modulo='contas'`).all();
    // A conferência é da parcela Widesys. Os lançamentos manuais não fazem parte da fonte.
    // As baixas locais entram na projeção para aplicar as regras reais de não duplicação.
    const dados: DadosFontesUnificacao = {
      titulos, baixas, movimentos, recebimentosWidesysLocais: locais,
      locatarios: [], pessoas: [], unidades: [], imoveis: [], contratos: [], contratosLegados: [],
      recebimentos: [], pagamentos: [], caixa, parametros: [], despesas: [], caixasDespesasGovernados: [],
      caixasDespesasDecisoes: [], contasContratosLegados: [],
    };
    return { lote, dados, governados, contas, gravados: [...titulos, ...baixas, ...movimentos] as Gravado[] };
  } finally {
    db.close();
  }
}

function saldosPorConta(itens: Financeiro[], catalogo: Conta[], contas: Map<string, string>, de: string, ate: string) {
  const iniciais = new Map(catalogo.map(c => ["id:" + c.legadoId, c.status === "STAGING" ? saldoInicialWidesys(c.snapshot) : null]));
  const grupos = Map.groupBy(itens.filter(r => r.escopo === "MOVIMENTO"), conta);
  const porConta = [...contas].map(([chave, codigo]) => {
    const inicial = iniciais.get(chave) ?? null;
    let liquidoAnterior = 0, liquidoPeriodo = 0, semDataOuValor = 0;
    for (const m of grupos.get(chave) ?? []) {
      if (!m.dataMovimento || m.valor === null) { semDataOuValor++; continue; }
      if (m.dataMovimento < de) liquidoAnterior += m.valor;
      else if (m.dataMovimento <= ate) liquidoPeriodo += m.valor;
    }
    const anterior = inicial === null || semDataOuValor ? null : inicial + liquidoAnterior;
    return { codigo, inicial, anterior, liquidoPeriodo, final: anterior === null ? null : anterior + liquidoPeriodo, semDataOuValor };
  });
  const completo = porConta.length > 0 && !grupos.has("") && porConta.every(c => c.final !== null);
  const total = (campo: "inicial" | "anterior" | "liquidoPeriodo" | "final") =>
    completo ? porConta.reduce((s, c) => s + (c[campo] ?? 0), 0) : null;
  return { completo, movimentosSemConta: grupos.get("")?.length ?? 0, inicial: total("inicial"),
    anterior: total("anterior"), liquidoPeriodo: total("liquidoPeriodo"), final: total("final"), porConta };
}

function campos(r: Financeiro) {
  const base = { natureza: r.natureza, statusImportacao: r.statusImportacao, quarentenaMotivo: r.quarentenaMotivo,
    snapshotHash: r.snapshotHash, conta: conta(r) };
  if ("vencimento" in r) {
    const { contratoLegadoId, pessoaLegadoId, vencimento, emissao, pagamento, competencia, valorOriginal,
      valorDevido, valorPago, valorAberto, juros, multa, desconto, situacaoNormalizada } = r;
    return { ...base, contratoLegadoId, pessoaLegadoId, vencimento, emissao, pagamento, competencia,
      valorOriginal, valorDevido, valorPago, valorAberto, juros, multa, desconto, situacaoNormalizada };
  }
  const { tituloEscopo, tituloLegadoId, valor } = r;
  if ("dataPagamento" in r) return { ...base, tituloEscopo, tituloLegadoId, valor,
    movimentoLegadoId: r.movimentoLegadoId, dataPagamento: r.dataPagamento, estornada: r.estornada };
  return { ...base, tituloEscopo, tituloLegadoId, valor, dataMovimento: r.dataMovimento, competencia: r.competencia };
}

function somar(linhas: Financeiro[], contas: Map<string, string>) {
  const porConta: Record<string, { quantidade: number; liquido: number }> = {};
  const totais = {
    TITULO_RECEBER: { quantidade: 0, devido: 0, pago: 0, aberto: 0 },
    TITULO_PAGAR: { quantidade: 0, devido: 0, pago: 0, aberto: 0 },
    BAIXA_RECEBER: { quantidade: 0, valor: 0, estornos: 0 },
    BAIXA_PAGAR: { quantidade: 0, valor: 0, estornos: 0 },
    MOVIMENTO: { quantidade: 0, entradas: 0, saidas: 0, liquido: 0, porConta },
  };
  for (const r of linhas) {
    totais[r.escopo].quantidade++;
    if ("vencimento" in r) {
      const t = totais[r.escopo];
      t.devido += r.valorDevido ?? 0;
      t.pago += r.valorPago ?? 0;
      t.aberto += r.valorAberto ?? 0;
    } else if ("dataPagamento" in r) {
      if (r.estornada) totais[r.escopo].estornos += r.valor ?? 0;
      else totais[r.escopo].valor += r.valor ?? 0;
    } else {
      // O valor do movimento já tem sinal na origem. Baixas nunca compõem o caixa.
      const valor = r.valor ?? 0;
      if (valor > 0) totais.MOVIMENTO.entradas += valor;
      else totais.MOVIMENTO.saidas -= valor;
      totais.MOVIMENTO.liquido += valor;
      const grupo = porConta[contas.get(conta(r)) ?? "semConta"] ??= { quantidade: 0, liquido: 0 };
      grupo.quantidade++;
      grupo.liquido += valor;
    }
  }
  return totais;
}

/** Reconstrói a parcela de cada movimento da captura que está no caixa do Brisa.
 * Um movimento agrupado pode ter uma parte no Brisa e outra no Widesys. */
export async function apurarOperacao({ dados, governados, gravados }: ReturnType<typeof lerBanco>) {
  const fontes = await derivarFontesUnificacao(dados, false);
  const ativas = filtrarFontesGovernadas(fontes, governados);
  const linhas = projetarFinanceiroWidesys(ativas, []).linhas;
  const porChave = new Map(linhas.map(l => [l.chave, l]));
  const removidas = new Set(fontes.map(f => f.chave).filter(chave => !porChave.has(chave)));
  const locais = dados.recebimentosWidesysLocais;
  const { localPorBaixaRepetida, porTitulo } = apurarBaixasWidesysLocais(dados.titulos, locais, dados.baixas, dados.movimentos);
  const porLocal = new Map(locais.map(b => [b.id, b]));
  const porMovimento = new Map(dados.movimentos.map(m => [m.legadoId, m]));
  const espelhadas = new Set<string>();
  const parcelaLocal = new Map<string, number>();
  for (const b of dados.baixas) {
    const id = localPorBaixaRepetida.get(b.id);
    const local = id && porLocal.get(id);
    const movimento = b.movimentoLegadoId && porMovimento.get(b.movimentoLegadoId);
    if (!local || !movimento) continue;
    const caixa = porChave.get(chaveFonte("BRISA", "MOVIMENTO", local.lancamentoCaixaId));
    const origem = porChave.get(chaveFonte("WIDESYS", "MOVIMENTO", movimento.id));
    const sentido = b.escopo === "BAIXA_PAGAR" ? "SAIDA" : "ENTRADA";
    // Não presumir conta, data ou correspondência por mera semelhança.
    // A parcela só substitui a que foi retida na projeção e com caixa ativo.
    if (!caixa?.contabiliza || !caixa.baixaLocalWidesys || caixa.natureza !== sentido ||
        caixa.valor !== local.valor || caixa.data !== local.dataPagamento || origem?.estado !== "ATIVO" ||
        origem.natureza !== sentido || origem.data !== caixa.data) continue;
    const parcela = (parcelaLocal.get(movimento.id) ?? 0) + local.valor;
    if (parcela > Math.abs(movimento.valor ?? 0) - (origem.valor ?? 0)) continue;
    parcelaLocal.set(movimento.id, parcela);
    espelhadas.add(b.id);
  }
  const excluidos: Financeiro[] = [], operacionais: Financeiro[] = [], informativos: Financeiro[] = [];
  for (const r of gravados) {
    const chave = chaveFonte("WIDESYS", r.escopo.replace("TITULO_", ""), r.id);
    const linha = porChave.get(chave);
    if (removidas.has(chave)) excluidos.push(r);
    else if ("dataPagamento" in r && espelhadas.has(r.id)) operacionais.push(r);
    else if (linha?.estado === "ATIVO" && !linha.cancelado) {
      const parcela = r.escopo === "MOVIMENTO" ? parcelaLocal.get(r.id) ?? 0 : 0;
      if ("dataPagamento" in r) operacionais.push(r);
      else if (!linha.contabiliza && !parcela) informativos.push(r);
      else if ("vencimento" in r) operacionais.push({ ...r, valorDevido: linha.valor ?? null,
        valorPago: linha.pago ?? null, valorAberto: linha.aberto ?? null });
      else operacionais.push({ ...r, valor: (linha.natureza === "SAIDA" ? -1 : 1) * ((linha.valor ?? 0) + parcela) });
    } else if (linha?.cancelado || !linha) informativos.push(r);
  }
  const baixasLocais = {
    espelhadasNoCaixa: espelhadas.size,
    semEspelhoConfirmado: locais.length - espelhadas.size,
    titulosComDivergenciaNaOrigem: [...porTitulo.values()].filter(t => t.revisarOrigem).length,
  };
  return { operacionais, informativos, excluidos, baixasLocais };
}

async function conferir() {
  const { values: { banco, diretorio, de, ate } } = parseArgs({ options: {
    banco: { type: "string", default: "/data/brisa.db" },
    diretorio: { type: "string", default: "data/legacy-widesys/operacao" }, de: { type: "string" }, ate: { type: "string" },
  } });
  if (!dataValida(de) || !dataValida(ate) || de > ate) throw new TypeError("PERIODO_INVALIDO");
  if (!statSync(banco, { throwIfNoEntry: false })?.isFile()) throw new TypeError("BANCO_INEXISTENTE");
  const plano = carregarPlanoOperacaoWidesys(diretorio);
  const leitura = lerBanco(banco);
  const { lote, dados, gravados, contas: contasBanco } = leitura;
  const caminhoCatalogos = resolve(diretorio, "..", "catalogos");
  const contasCaptura = existsSync(resolve(caminhoCatalogos, "manifest.json"))
    ? carregarPlanoCatalogosWidesys(caminhoCatalogos).registros.filter(c => c.modulo === "contas") : [];
  const manifesto = JSON.parse(readFileSync(resolve(diretorio, "manifest.json"), "utf8"));
  const movimentos = manifesto.modules.movimentacoes;
  const totalGlobalConferido = manifesto.contentHash.toLowerCase() === plano.manifestoHash && movimentos?.globalCountVerified === true
    && movimentos.globalReportedTotal === plano.reconciliacao.MOVIMENTO.quantidade;
  const capturaAplicada = lote?.capturaId === plano.capturaId && lote.manifestoHash === plano.manifestoHash
    && ["CONCLUIDO", "QUARENTENA"].includes(lote.status) && lote.totalEsperado === plano.registros.length
    && lote.totalEsperado === lote.totalProcessado;
  const periodoCoberto = escopos.every(escopo => plano.escoposCobertos.includes(escopo))
    && (["TITULO_RECEBER", "TITULO_PAGAR", "MOVIMENTO"] as const).every(escopo => {
      const cobertura = plano.coberturaTemporal[escopo];
      return cobertura && cobertura.inicio <= de && cobertura.fim >= ate;
    });
  const fonte = plano.registros.filter((r): r is Financeiro => r.escopo !== "CONTRATO" && r.escopo !== "CONTRATO_PARTE");
  const porId = new Map(gravados.map(r => [identidade(r), r]));
  const chaves = new Set(fonte.map(identidade));
  const duplicados = gravados.length - porId.size;
  const ausentes = gravados.filter(r => !chaves.has(identidade(r)) && String(r.statusImportacao) === "AUSENTE_NA_FONTE");
  const anteriores = gravados.filter(r => !chaves.has(identidade(r)) && String(r.statusImportacao) !== "AUSENTE_NA_FONTE");
  const destaCaptura = gravados.filter(r => chaves.has(identidade(r)));
  type Diferenca = { faltam: number; divergentes: number; porCampo: Record<string, number> };
  const diferencas: Partial<Record<Escopo, Diferenca>> = {};
  for (const r of fonte) {
    const g = porId.get(identidade(r));
    const atual: Record<string, unknown> = g ? campos(g) : {};
    const alterados = Object.entries(campos(r)).filter(([campo, valor]) => atual[campo] !== valor);
    if (!alterados.length) continue;
    const grupo: Diferenca = diferencas[r.escopo] ??= { faltam: 0, divergentes: 0, porCampo: {} };
    if (!g) { grupo.faltam++; continue; }
    grupo.divergentes++;
    for (const [campo] of alterados) grupo.porCampo[campo] = (grupo.porCampo[campo] ?? 0) + 1;
  }
  const { operacionais, informativos, excluidos, baixasLocais } = await apurarOperacao(leitura);
  const codigos = [...new Set([
    ...[...contasCaptura, ...contasBanco].map(c => "id:" + c.legadoId),
    ...[...fonte, ...gravados].filter(r => r.escopo === "MOVIMENTO").map(conta).filter(Boolean),
  ])].sort();
  const contas = new Map(codigos.map((c, i) => [c, "conta" + (i + 1)]));
  const saldos = {
    captura: saldosPorConta(fonte, contasCaptura, contas, de, ate),
    banco: saldosPorConta(destaCaptura, contasBanco, contas, de, ate),
    operacaoWidesys: saldosPorConta(operacionais, contasBanco, contas, de, ate),
  };
  const coberturaSaldos = periodoCoberto && totalGlobalConferido && saldos.captura.completo && saldos.banco.completo;
  const saldosGravadosIguais = coberturaSaldos && isDeepStrictEqual(saldos.captura, saldos.banco);
  const saldosOperacionaisIguais = coberturaSaldos && isDeepStrictEqual(saldos.captura, saldos.operacaoWidesys);
  const noPeriodo = (r: Financeiro) => {
    const dia = data(r);
    return !!dia && dia >= de && dia <= ate;
  };
  function resumir(filtro: (r: Financeiro) => boolean) {
    const resumo = (itens: Financeiro[]) => somar(itens.filter(filtro), contas);
    const captura = resumo(fonte), banco = resumo(destaCaptura), operacaoWidesys = resumo(operacionais);
    const efeitos = Object.entries({
      quarentena: destaCaptura.filter(r => r.statusImportacao === "QUARENTENA"),
      excluidosOuInativados: excluidos, ausentesNaFonte: ausentes, anterioresForaDaCapturaAtual: anteriores,
      canceladosInformativosOuEspelhados: informativos,
    }).flatMap(([nome, itens]) => itens.some(filtro) ? [[nome, resumo(itens)]] : []);
    return { captura, banco, operacaoWidesys, totaisGravadosIguais: isDeepStrictEqual(captura, banco),
      totaisOperacionaisIguais: isDeepStrictEqual(captura, operacaoWidesys), efeitos: Object.fromEntries(efeitos) };
  }
  const geral = resumir(() => true), periodo = resumir(noPeriodo);
  const gravacaoIntegra = capturaAplicada && periodoCoberto && !duplicados && !Object.keys(diferencas).length
    && geral.totaisGravadosIguais && periodo.totaisGravadosIguais;
  console.log(JSON.stringify({
    capturaId: plano.capturaId, dataNegocio: plano.dataNegocio, de, ate, periodoCoberto, capturaAplicada,
    criterio: "Centavos. Títulos por vencimento, baixas por pagamento, caixa por data do movimento. Saldo inicial mais movimentos assinados. O caixa local substitui apenas a parcela espelhada e comprovada no Widesys.",
    coberturaMovimentos: plano.coberturaTemporal.MOVIMENTO, totalGlobalConferido, totalMovimentosOrigem: movimentos?.globalReportedTotal,
    coberturaSaldos, saldosGravadosIguais, saldosOperacionaisIguais, saldos,
    gravacaoIntegra, duplicados, diferencas, semDataNaCaptura: fonte.filter(r => !data(r)).length,
    baixasLocaisSobreTitulosWidesys: dados.recebimentosWidesysLocais.length, baixasLocais, geral, periodo,
  }, null, 2));
  if (!gravacaoIntegra || !saldosGravadosIguais) process.exitCode = 1;
  else if (!saldosOperacionaisIguais || !geral.totaisOperacionaisIguais || !periodo.totaisOperacionaisIguais ||
    baixasLocais.semEspelhoConfirmado || baixasLocais.titulosComDivergenciaNaOrigem) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) conferir().catch((erro: unknown) => {
  const codigo = erro instanceof ErroImportacaoOperacaoWidesys ? erro.codigo
    : erro instanceof TypeError && erro.message === "PERIODO_INVALIDO" ? "PERIODO_INVALIDO_USE_AAAA_MM_DD"
    : erro instanceof TypeError && erro.message === "BANCO_INEXISTENTE" ? "BANCO_INEXISTENTE"
    : "NAO_FOI_POSSIVEL_CONFERIR_CAPTURA_E_BANCO";
  console.error(JSON.stringify({ erro: codigo }));
  process.exitCode = 1;
});
