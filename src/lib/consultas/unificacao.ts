import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { perfilAtual, perfilPodeVerComissoes } from "../autorizacao";
import { exigirPermissaoAcesso } from "../acesso/servidor";
import { prisma } from "../db";
import { normalizar } from "../dominio/normalizacao";
import { operacaoNaRequisicao } from "./operacao-na-requisicao";
import { dataIntervaloFinanceiro, mesOperacionalUnificado } from "../unificacao/periodo";
import { correspondeOrigem, resumirOrganizacaoFinanceira } from "../unificacao/origens";
import { apresentarClassificacaoDespesa, carregarClassificacoesApresentacao } from "../despesas/classificacao-apresentacao";
import { DOMINIOS_UNIFICACAO, type FiltrosUnificacao, type FonteUnificacao, type LinhaUnificada, type ListaUnificada } from "../unificacao/tipos";

// O filtro precisa preceder a busca, que também consulta os valores dos campos.
// Não modifique a fotografia reutilizada nos cálculos da operação.
function semCamposComissao<T extends FonteUnificacao>(registro: T): T {
  const campos = registro.campos;
  if (!campos.taxa && !campos.administracao && !campos.composicao) return registro;
  const publicos = { ...campos };
  delete publicos.taxa;
  delete publicos.administracao;
  delete publicos.composicao;
  return { ...registro, campos: publicos };
}

const ler = cache(async (dominio?: "RECEBER" | "PAGAR") => {
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  const perfil = await perfilAtual();
  if (!["ADMINISTRADOR", "FINANCEIRO"].includes(perfil)) notFound();
  const operacao = await operacaoNaRequisicao(dominio);
  return filtrarOperacaoVisivel(operacao, perfil);
});

/** Restringe os dados da projeção de acordo com o perfil já autorizado pelo chamador. */
export function filtrarOperacaoVisivel(operacao: Awaited<ReturnType<typeof operacaoNaRequisicao>>, perfil: string) {
  if (perfilPodeVerComissoes(perfil)) return { ...operacao, perfil };
  // Uma nota com parcela restrita não pode revelar seu total por outra tela,
  // pelos candidatos de duplicidade ou pela fonte associada a outro título.
  const chavesRestritas = new Set(operacao.fontes.filter(f => f.restrito || parametroReservado(f)).map(f => f.chave));
  const dependentes = new Map<string, string[]>();
  for (const linha of operacao.linhas) {
    if (linha.restrito || parametroReservado(linha)) chavesRestritas.add(linha.chave);
    for (const fonte of linha.tituloChave ? [...linha.fontes, linha.tituloChave] : linha.fontes) {
      const vinculadas = dependentes.get(fonte) ?? [];
      vinculadas.push(linha.chave); dependentes.set(fonte, vinculadas);
    }
  }
  // Percorre cada vínculo uma vez: propaga inclusive cadeias e ciclos, sem
  // depender da ordem da consulta nem refazer a lista inteira a cada nível.
  const fila = [...chavesRestritas];
  for (let indice = 0; indice < fila.length; indice++) {
    for (const chave of dependentes.get(fila[indice]) ?? []) {
      if (!chavesRestritas.has(chave)) { chavesRestritas.add(chave); fila.push(chave); }
    }
  }
  return { ...operacao, perfil,
    fontes: operacao.fontes.filter(f => !chavesRestritas.has(f.chave)).map(semCamposComissao),
    linhas: operacao.linhas.filter(l => !chavesRestritas.has(l.chave)).map(l => ({ ...semCamposComissao(l), candidatos: l.candidatos.filter(c => !chavesRestritas.has(c.chave)) })),
  };
}

const parametroReservado = (linha: FonteUnificacao) =>
  linha.dominio === "PARAMETRO" &&
  /COMISS|TAXA.{0,20}ADMINISTR/.test(normalizar(`${linha.titulo} ${linha.descricao}`));

export function hojeUnificacao(): string {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return ["year","month","day"].map(tipo => partes.find(p => p.type === tipo)?.value).join("-");
}
const venceu = (linha: LinhaUnificada, hoje: string) => !linha.cancelado && (linha.aberto ?? 0) > 0 && Boolean(linha.vencimento && linha.vencimento < hoje);

export async function listarUnificados(filtros: FiltrosUnificacao = {}): Promise<ListaUnificada> {
  const dados = await ler();
  const lista = filtrarLista(dados, filtros);
  return filtros.dominio === "PAGAR" ? apresentarClassificacaoLista(lista, dados.perfil) : lista;
}

export async function listarTitulosFinanceiros(
  filtros: FiltrosUnificacao & { dominio: "RECEBER" | "PAGAR" },
  exportarCompetencias?: ReadonlySet<string>,
): Promise<ListaUnificada> {
  if (exportarCompetencias) await exigirPermissaoAcesso("relatorios.exportar", { global: true });
  const dados = await ler(filtros.dominio);
  const lista = filtrarLista(dados, filtros, exportarCompetencias);
  return filtros.dominio === "PAGAR" ? apresentarClassificacaoLista(lista, dados.perfil) : lista;
}

async function apresentarClassificacaoLista(lista: ListaUnificada, perfil: string): Promise<ListaUnificada> {
  const classificacoes = await carregarClassificacoesApresentacao(prisma, lista.itens, perfil);
  return classificacoes.size ? { ...lista, itens: lista.itens.map(item => apresentarClassificacaoDespesa(item, classificacoes)) } : lista;
}

/** A entrada já deve ter passado pela autorização e pelas restrições de visibilidade de ler(). */
export function filtrarLista(
  { linhas, decisoes }: Pick<Awaited<ReturnType<typeof ler>>, "linhas" | "decisoes">,
  filtros: FiltrosUnificacao,
  exportarCompetencias?: ReadonlySet<string>,
): ListaUnificada {
  const hoje = hojeUnificacao();
  const q = normalizar(filtros.q?.slice(0,120));
  const dominio = DOMINIOS_UNIFICACAO.find(d => d === filtros.dominio);
  const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(filtros.mes ?? "") ? filtros.mes : null;
  const de = /^\d{4}-\d{2}-\d{2}$/.test(filtros.de ?? "") ? filtros.de : null;
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(filtros.ate ?? "") ? filtros.ate : null;
  const estados = ["ATIVO","PENDENTE","VINCULADO","QUARENTENA","REVISAR","AUSENTE"];
  const filtro = estados.includes(filtros.estado ?? "") ? filtros.estado : null;
  const meses = !exportarCompetencias && (dominio === "PAGAR" || dominio === "RECEBER") ? new Set<string>() : null;
  const universo = linhas.filter(l => {
    if (dominio && l.dominio !== dominio) return false;
    // Sugere os meses da mesma leitura autorizada, inclusive fora da página e do mês aberto.
    const competencia = meses || mes || exportarCompetencias?.size ? mesOperacionalUnificado(l) : null;
    if (meses && competencia && l.estado !== "VINCULADO" && (l.estado !== "AUSENTE" || filtro === "AUSENTE")) meses.add(competencia);
    if (filtro && (dominio === "PAGAR" || dominio === "RECEBER") && l.estado !== filtro) return false;
    if (!correspondeOrigem(l, filtros.origem)) return false;
    if (q && !normalizar(`${l.titulo} ${l.descricao} ${Object.values(l.campos).filter(c => l.origem !== "BRISA" || c.tipo !== "dinheiro").map(c => c.valor).join(" ")}`).includes(q)) return false;
    if (exportarCompetencias) {
      if (exportarCompetencias.size && (!competencia || !exportarCompetencias.has(competencia))) return false;
    } else if (mes && competencia !== mes) return false;
    if (de || ate) {
      const data = dataIntervaloFinanceiro(l);
      if (!data || (de && data < de) || (ate && data > ate)) return false;
    }
    if ((filtros.situacao || filtros.vencidos) && (l.dominio === "PAGAR" || l.dominio === "RECEBER")) {
      if (l.estado !== "ATIVO" || !l.contabiliza || l.cancelado || l.informativo || l.aberto == null) return false;
      if (filtros.situacao === "aberto" && l.aberto <= 0) return false;
      if (filtros.situacao === "quitado" && l.aberto !== 0) return false;
    }
    if (filtros.vencidos && !venceu(l,hoje)) return false;
    if (filtros.papel && !l.papeis?.includes(filtros.papel)) return false;
    return true;
  });
  const resumo: ListaUnificada["resumo"] = { ativos: 0, pendentes: 0, vinculados: 0, quarentena: 0, devido: 0, pago: 0, aberto: 0, devidoPendente: 0, pagoPendente: 0, abertoPendente: 0, entradas: 0, saidas: 0, vencidos: 0, valorVencido: 0 };
  for (const l of universo) {
    if (l.estado === "ATIVO") resumo.ativos++;
    if (l.estado === "VINCULADO") resumo.vinculados++;
    if (l.estado === "PENDENTE" || l.estado === "REVISAR") resumo.pendentes++;
    if (l.estado === "QUARENTENA") resumo.quarentena++;
    if ((l.estado === "PENDENTE" || l.estado === "REVISAR") && (l.dominio === "RECEBER" || l.dominio === "PAGAR") && !l.cancelado) {
      resumo.devidoPendente += l.valor ?? 0; resumo.pagoPendente += l.pago ?? 0; resumo.abertoPendente += l.aberto ?? 0;
    }
    if (!l.contabiliza) continue;
    if (l.dominio === "RECEBER" || l.dominio === "PAGAR") {
      resumo.devido += l.valor ?? 0; resumo.pago += l.pago ?? 0; resumo.aberto += l.aberto ?? 0;
      if (venceu(l,hoje)) { resumo.vencidos++; resumo.valorVencido += l.aberto ?? 0; }
    }
    if (l.dominio === "MOVIMENTO") {
      if (l.natureza === "ENTRADA") resumo.entradas += l.valor ?? 0;
      if (l.natureza === "SAIDA") resumo.saidas += l.valor ?? 0;
    }
  }
  const resultado = universo.filter(l => filtro ? l.estado === filtro : l.estado !== "VINCULADO" && l.estado !== "AUSENTE").sort((a,b) => (b.vencimento ?? b.data ?? "").localeCompare(a.vencimento ?? a.data ?? "") || a.titulo.localeCompare(b.titulo,"pt-BR") || a.chave.localeCompare(b.chave));
  const porPagina = exportarCompetencias ? Math.max(1, resultado.length)
    : Number.isSafeInteger(filtros.porPagina) && filtros.porPagina! > 0 ? Math.min(filtros.porPagina!,100) : 25;
  const paginas = Math.max(1,Math.ceil(resultado.length/porPagina));
  const pagina = Math.min(Number.isSafeInteger(filtros.pagina) && filtros.pagina! > 0 ? filtros.pagina! : 1,paginas);
  return { itens: resultado.slice((pagina-1)*porPagina,pagina*porPagina).map(linha => ({ ...linha, vencido: venceu(linha, hoje) })),
    ...(meses ? { competenciasDisponiveis: [...meses].sort().reverse() } : {}),
    total: resultado.length, pagina, paginas, porPagina, resumo, sincronizado: decisoes.length > 0 };
}

export async function detalheUnificado(chave: string, buscaDestino?: string) {
  const { linhas, fontes, perfil } = await ler();
  const encontrado = linhas.find(l => l.chave === chave);
  const registro = encontrado && { ...encontrado, vencido: venceu(encontrado, hojeUnificacao()) };
  if (!registro) return null;
  const chaves = new Set(registro.candidatos.map(c => c.chave));
  const busca = normalizar(buscaDestino?.slice(0,120));
  const candidatos = linhas.filter(l => l.chave !== chave && l.dominio === registro.dominio && l.estado === "ATIVO" && (!busca ? chaves.has(l.chave) : normalizar(`${l.titulo} ${l.descricao}`).includes(busca))).slice(0,100);
  const historico = await prisma.unificacaoDecisao.findMany({ where: { registroChave: chave }, orderBy: { criadoEm: "desc" }, take: 30, select: { acao: true, justificativa: true, criadoEm: true } });
  const chavesFonte = new Set(registro.fontes);
  const associadas = fontes.filter(f => chavesFonte.has(f.chave));
  // Detalhes financeiros ficam ligados ao título. As baixas não entram de novo
  // nos totais; a ligação reversa usa os IDs capturados pelo importador.
  const baixas = linhas.filter(l => l.dominio.startsWith("BAIXA_") && l.estado !== "VINCULADO" && l.estado !== "AUSENTE" && l.tituloChave && chavesFonte.has(l.tituloChave));
  const classificacoes = await carregarClassificacoesApresentacao(prisma, [registro, ...candidatos, ...associadas], perfil);
  return {
    registro: apresentarClassificacaoDespesa(registro, classificacoes),
    candidatos: candidatos.map(candidato => apresentarClassificacaoDespesa(candidato, classificacoes)),
    fontes: associadas.map(fonte => apresentarClassificacaoDespesa(fonte, classificacoes)),
    historico, baixas,
  };
}

export async function resumoUnificacao() {
  const [receber,pagar,movimentos,pessoas,contratos] = await Promise.all([
    listarUnificados({ dominio: "RECEBER", porPagina: 1 }), listarUnificados({ dominio: "PAGAR", porPagina: 1 }), listarUnificados({ dominio: "MOVIMENTO", porPagina: 1 }), listarUnificados({ dominio: "PESSOA", porPagina: 1 }), listarUnificados({ dominio: "CONTRATO", porPagina: 1 }),
  ]);
  return { receber: receber.resumo, pagar: pagar.resumo, movimentos: movimentos.resumo, pessoas: pessoas.resumo, contratos: contratos.resumo };
}

/** Projeção operacional atual e trilha histórica dos lotes, mantidas separadas. */
export async function organizacaoDosDados() {
  await exigirPermissaoAcesso("unificacao.ver", { global: true });
  const { linhas } = await ler();
  const [planilhas, ultimoWidesys, ultimaAnalise, excluidos] = await Promise.all([
    prisma.importacaoPlanilhaLinha.groupBy({ by: ["status"], where: { reservado: false }, _count: { _all: true } }),
    prisma.importacaoLegadoLote.findFirst({ where: { origem: "WIDESYS" }, orderBy: { capturadoEm: "desc" }, select: { capturadoEm: true, concluidoEm: true, status: true } }),
    prisma.unificacaoDecisao.findFirst({ where: { acao: "ANALISAR" }, orderBy: { criadoEm: "desc" }, select: { criadoEm: true } }),
    prisma.recursoGovernado.count({ where: { status: { not: "ATIVO" } } }),
  ]);
  const ultimoExcel = await prisma.importacaoPlanilhaLote.findFirst({ orderBy: { criadoEm: "desc" }, select: { criadoEm: true } });
  return {
    ...resumirOrganizacaoFinanceira(linhas), ultimoWidesys, ultimaAnalise: ultimaAnalise?.criadoEm ?? null,
    ultimoExcel: ultimoExcel?.criadoEm ?? null, excluidos,
    planilhas: {
      importados: planilhas.find(p => p.status === "IMPORTADO")?._count._all ?? 0,
      existentes: planilhas.find(p => p.status === "JA_EXISTENTE")?._count._all ?? 0,
      pendentes: planilhas.find(p => p.status === "PENDENTE")?._count._all ?? 0,
    },
  };
}
