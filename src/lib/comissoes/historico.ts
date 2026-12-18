import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { calcularRecebimento } from "@/lib/dominio/comissao";
import { filtrarFontesGovernadas } from "@/lib/governanca/filtros";
import { carregarDadosFontesUnificacao, derivarFontesUnificacao } from "@/lib/unificacao/fontes";
import { mesOperacionalUnificado } from "@/lib/unificacao/periodo";
import { projetarFinanceiroWidesys } from "@/lib/unificacao/projecao-widesys";
import { lerComposicao } from "./composicao-widesys";
import { cruzarPendencia, verificarBaixas } from "./cruzamento-widesys";
import { identificarEmpreendimento } from "./empreendimento-widesys";
import type { EscolhaHistorico, ItemHistorico } from "./historico-tipos";
import { lerPercentual } from "./percentual";
import { carregarRegras, empreendimentosAtivos } from "./regras";

type Banco = Prisma.TransactionClient;
const hash = (valores: unknown[]) => createHash("sha256").update(JSON.stringify(valores)).digest("hex");

// A mesma projeção do financeiro já considera estornos, baixas locais e a volta
// do mesmo pagamento pela importação. Nunca se soma a tabela de baixas aqui.
export async function fontesComissao(tx: Banco) {
  const [dados, governados] = await Promise.all([
    carregarDadosFontesUnificacao(tx, "RECEBER", false),
    tx.recursoGovernado.findMany({
      where: { tipo: { in: ["TITULO", "IMOVEL_LEGADO", "CONTRATO_LEGADO", "MOVIMENTO_LEGADO"] }, status: { not: "ATIVO" } },
      select: { tipo: true, origemId: true, status: true },
    }),
  ]);
  const fontes = (await derivarFontesUnificacao(dados, false)).filter(f => f.dominio === "RECEBER");
  const { linhas } = projetarFinanceiroWidesys(filtrarFontesGovernadas(fontes, governados), []);
  return { dados, linhas, bloqueados: new Set(governados.map(g => g.tipo + ":" + g.origemId)) };
}

function planoContrato(snapshot: string) {
  try {
    const rotulos = JSON.parse(snapshot)?.campos?.planoconta_catid_rotulo;
    const plano = Array.isArray(rotulos) ? rotulos[0] : rotulos;
    return typeof plano === "string" ? plano : null;
  } catch {
    return null;
  }
}

export async function lerHistorico(tx: Banco, inicio = "1900-01", fim = "2100-12", contexto?: Awaited<ReturnType<typeof fontesComissao>>) {
  const { linhas, dados, bloqueados } = contexto ?? await fontesComissao(tx);
  const recebidos = new Map<string, { mes: string; recebido: number; linha: typeof linhas[number] }>();
  for (const linha of linhas) {
    if (linha.origem !== "WIDESYS" || !linha.contabiliza || linha.restrito || !linha.pago || linha.pago <= 0) continue;
    const mes = mesOperacionalUnificado(linha);
    if (mes && mes >= inicio && mes <= fim) recebidos.set(linha.origemId, { mes, recebido: linha.pago, linha });
  }
  const ids = [...recebidos.keys()];
  const [titulos, contratos, salvas, fechamentos, empreendimentos, regras] = await Promise.all([
    tx.tituloFinanceiroLegado.findMany({
      where: { id: { in: ids }, origem: "WIDESYS", escopo: "TITULO_RECEBER", natureza: "RECEBER" },
      select: { id: true, legadoId: true, contratoLegadoId: true, planoContaRotulo: true, pessoaLegadoId: true,
        contrapartePapelOrigem: true, vencimento: true, pagamento: true, valorPago: true, situacaoNormalizada: true,
        valorDevido: true, juros: true, multa: true, desconto: true, snapshot: true, statusImportacao: true },
    }),
    tx.contratoLegado.findMany({ where: { origem: "WIDESYS" },
      select: { legadoId: true, snapshot: true } }),
    tx.comissaoHistoricaWidesys.findMany({ where: { tituloId: { in: ids } } }),
    tx.fechamentoMensal.findMany({ select: { mesLancamento: true } }),
    empreendimentosAtivos(tx), carregarRegras(tx),
  ]);
  const planos = new Map(contratos.map(c => [c.legadoId, planoContrato(c.snapshot)]));
  const porContrato = new Map(dados.contratosLegados.map(c => [c.legadoId, { ...c, plano: planos.get(c.legadoId) ?? null }]));
  const porImovel = new Map(dados.imoveis.map(i => [i.legadoId, i]));
  const nomes = new Map(empreendimentos.map(e => [e.id, e.nome]));
  const fechados = new Set(fechamentos.map(f => f.mesLancamento));
  const porTitulo = new Map(salvas.map(s => [s.tituloId, s]));
  const assinaturas = new Map<string, string>();
  const versaoRegras = hash([regras.versao, empreendimentos]);

  const analisados = titulos.map(t => {
    const { mes, recebido, linha } = recebidos.get(t.id)!;
    const contrato = porContrato.get(t.contratoLegadoId ?? "");
    const imovel = porImovel.get(contrato?.imovelLegadoId ?? "");
    const indisponivel = Boolean(t.contratoLegadoId && (!contrato || contrato.statusImportacao !== "STAGING"
      || bloqueados.has("CONTRATO_LEGADO:" + contrato.id)
      || (contrato.imovelLegadoId && (!imovel || bloqueados.has("IMOVEL_LEGADO:" + imovel.id)))));
    const plano = t.planoContaRotulo ?? "";
    const vinculo = identificarEmpreendimento(plano, imovel ?? null, empreendimentos, contrato?.plano ?? null);
    const composicao = lerComposicao(t);
    const fechado = fechados.has(mes);
    const divergente = !!linha.avisos?.length || t.statusImportacao !== "STAGING" || t.valorDevido !== linha.valor;
    const parcial = linha.aberto !== 0 || recebido !== linha.valor;
    const cruzar = (!fechado || porTitulo.has(t.id)) && !divergente && !indisponivel && !composicao.semAluguel && !linha.baixaLocalWidesys
      && recebido === t.valorPago && (!!composicao.motivo || parcial || !vinculo.id);
    return { t, mes, recebido, linha, contrato, imovel, indisponivel, plano, vinculo, composicao, fechado, divergente, parcial, cruzar };
  });
  const baixas = await verificarBaixas(tx, analisados.filter(a => a.cruzar).map(a => a.t), bloqueados);
  const itens = analisados.map(({ t, mes, recebido, linha, contrato, imovel, indisponivel, plano, vinculo, composicao,
    fechado, divergente, parcial }): ItemHistorico => {
    const movimento = baixas.get(t.legadoId);
    const prova = movimento ? cruzarPendencia(t, composicao, movimento, porContrato, porImovel, empreendimentos, bloqueados) : null;
    const { semAluguel, motivo: duvida, ...partes } = composicao;
    // Identidade material estável entre capturas. Timestamp e ID do lote não entram.
    const assinatura = hash([t.legadoId, t.pessoaLegadoId, t.contratoLegadoId, contrato?.plano, contrato?.imovelLegadoId,
      imovel?.nome, imovel?.tipo, imovel?.empreendimentoNome, indisponivel, plano, mes, linha.vencimento, linha.data,
      t.valorDevido, recebido, linha.aberto, divergente, semAluguel, duvida, partes,
      ...(prova?.resultado ? [prova.resultado, prova.referencia, prova.empreendimentoId] : [])]);
    assinaturas.set(t.id, assinatura);
    const salva = porTitulo.get(t.id);
    const versao = hash([assinatura, salva?.versao, versaoRegras, fechado, prova?.evidencia]);
    const vigente = salva && salva.acao !== "DESFAZER" ? salva : undefined;
    const alterado = vigente && (vigente.assinatura !== assinatura || (vigente.empreendimentoId && !nomes.has(vigente.empreendimentoId)));
    let empreendimentoId = indisponivel ? null : prova?.empreendimentoId ?? vinculo.id;
    let base: number | null = prova?.resultado === "ALUGUEL" ? partes.aluguel
      : duvida || parcial || divergente || semAluguel || prova?.resultado === "CONFERIR_BASE" ? null : partes.aluguel - partes.abatimento;
    let estado: ItemHistorico["estado"] = "PENDENTE";
    let motivo = "";
    let manual = false;
    let taxaBps: number | null = null;
    if (alterado) {
      motivo = "Os dados do recebimento ou do empreendimento mudaram. Confira novamente.";
    } else if (vigente?.acao === "EXCLUIR") {
      estado = "FORA";
      manual = true;
      motivo = "Retirado da apuração pelo administrador.";
    } else if (vigente) {
      manual = vigente.acao === "CONFIRMAR";
      estado = manual ? "REVISADO" : "AUTOMATICO";
      empreendimentoId = vigente.empreendimentoId;
      base = vigente.base;
      taxaBps = vigente.taxaBps;
      motivo = manual ? "Base e empreendimento confirmados pelo administrador." : prova?.motivo ?? "Aluguel identificado com taxa do Brisa registrada.";
    } else if (prova?.resultado === "TARIFA") {
      estado = "FORA";
      partes.outros = recebido;
      motivo = prova.motivo!;
    } else if (prova?.resultado === "CONFERIR_BASE") {
      motivo = prova.motivo!;
    } else if (semAluguel) {
      estado = "FORA";
      motivo = "Plano sem aluguel identificado.";
    } else if (divergente) motivo = "Confira a baixa feita no Brisa e a última captura.";
    else if (duvida && prova?.resultado !== "ALUGUEL") motivo = duvida;
    else if (parcial) motivo = "Confirme quanto do pagamento corresponde a aluguel.";
    else if (indisponivel) motivo = "Contrato ou imóvel indisponível para confirmação.";
    else if (!empreendimentoId) motivo = vinculo.motivo;
    else if (base !== null && base > 0 && base <= recebido) {
      estado = "AUTOMATICO";
      motivo = prova?.motivo ?? vinculo.motivo;
      taxaBps = regras.resolver(empreendimentoId, mes).taxaBps;
    } else motivo = "Confira o aluguel após abatimentos.";
    const comissao = base !== null && taxaBps !== null
      ? calcularRecebimento({ valor: base, recebido: base, iptu: 0, cond: 0, taxaComissaoBps: taxaBps }).comissao : null;
    return { id: t.id, legadoId: t.legadoId, versao, mes, recebido, plano: plano || "Sem plano",
      imovel: indisponivel ? null : imovel?.nome ?? imovel?.referencia ?? prova?.imovel ?? null, ...partes,
      ...(prova?.evidencia ? { evidencia: prova.evidencia } : {}),
      empreendimentoId, empreendimento: nomes.get(empreendimentoId ?? "") ?? null,
      base, taxaBps, comissao, estado, motivo, manual, fechado };
  });
  itens.sort((a, b) => b.mes.localeCompare(a.mes) || a.legadoId.localeCompare(b.legadoId, "pt-BR", { numeric: true }));
  return { itens, empreendimentos, regras, assinaturas, porTitulo };
}

/** Carga inicial explícita. A chave do próprio título impede uma segunda comissão. */
export async function fixarAutomaticas(tx: Banco) {
  const { itens, assinaturas, porTitulo } = await lerHistorico(tx);
  const novas = itens.filter(i => i.estado === "AUTOMATICO" && !i.fechado && !porTitulo.has(i.id));
  if (!novas.length) return 0;
  const resultado = await tx.comissaoHistoricaWidesys.createMany({ data: novas.map(i => ({
    tituloId: i.id, assinatura: assinaturas.get(i.id)!, acao: "AUTOMATICO",
    empreendimentoId: i.empreendimentoId, base: i.base, taxaBps: i.taxaBps,
  })) });
  return resultado.count;
}

export async function salvarHistorico(tx: Banco, usuarioId: string, escolhas: EscolhaHistorico[]) {
  const admin = await tx.usuario.findUnique({ where: { id: usuarioId }, select: { ativo: true, perfil: true } });
  if (!admin?.ativo || admin.perfil !== "ADMINISTRADOR") return { erro: "Apenas administradores podem revisar comissões." };
  if (!Array.isArray(escolhas) || !escolhas.length || escolhas.length > 500) return { erro: "Selecione entre 1 e 500 recebimentos." };
  const { itens, empreendimentos, regras, assinaturas, porTitulo } = await lerHistorico(tx);
  const disponiveis = new Map(itens.map(i => [i.id, i]));
  const ajustes = [];
  for (const e of escolhas) {
    const i = disponiveis.get(e?.id);
    if (!i || i.fechado || i.versao !== e.versao) return { erro: "Competência fechada, registro repetido ou dados alterados. Atualize a página." };
    disponiveis.delete(i.id);
    if (!["CONFIRMAR", "EXCLUIR", "DESFAZER"].includes(e.acao)
      || (e.acao === "DESFAZER" ? !i.manual : i.estado !== "PENDENTE")) return { erro: "Esta decisão não está disponível." };
    let empreendimentoId: string | null = null;
    let base: number | null = null;
    let taxaBps: number | null = null;
    if (e.acao === "CONFIRMAR") {
      const emp = empreendimentos.find(p => p.id === e.empreendimentoId);
      if (!emp) return { erro: "Escolha um empreendimento ativo." };
      empreendimentoId = emp.id;
      const valor = i.base ?? e.base;
      const teto = Math.min(i.recebido, i.aluguel || i.recebido);
      if (typeof valor !== "number" || !Number.isSafeInteger(valor) || valor <= 0 || valor > teto
        || (e.base !== undefined && e.base !== valor)) return { erro: "Confira o valor do aluguel efetivamente recebido." };
      base = valor;
      const taxa = e.percentual === undefined ? regras.resolver(emp.id, i.mes).taxaBps
        : typeof e.percentual === "string" ? lerPercentual(e.percentual) : undefined;
      if (taxa === undefined) return { erro: "Informe uma taxa válida." };
      taxaBps = taxa;
    }
    ajustes.push({ tituloId: i.id, assinatura: assinaturas.get(i.id)!, acao: e.acao, empreendimentoId, base, taxaBps,
      versao: (porTitulo.get(i.id)?.versao ?? 0) + 1 });
  }
  for (const dados of ajustes) {
    if (dados.versao === 1) await tx.comissaoHistoricaWidesys.create({ data: dados });
    else await tx.comissaoHistoricaWidesys.update({ where: { tituloId: dados.tituloId, versao: dados.versao - 1 }, data: dados });
  }
  await tx.eventoComissaoHistorica.createMany({ data: ajustes.map(a => ({ ...a, usuarioId })) });
  return { quantidade: ajustes.length };
}
