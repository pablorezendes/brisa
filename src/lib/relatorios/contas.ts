import "server-only";
import { notFound } from "next/navigation";
import { acessoAtual } from "../acesso/servidor";
import { acessoOperacionalGlobal, pode, type PoliticaAcesso } from "../acesso/politica";
import { listarTitulosFinanceiros } from "../consultas/unificacao";
import { prisma } from "../db";
import { origensDoRegistro, ROTULOS_ORIGEM_DADOS } from "../unificacao/origens";
import { mesOperacionalUnificado } from "../unificacao/periodo";
import type { LinhaUnificada } from "../unificacao/tipos";

/** Um título por linha. Valores em centavos, somados apenas quando contabiliza for verdadeiro. */
export type LinhaConta = {
  id: string;
  competencia: string | null;
  vencimento: string | null;
  dataPagamento: string | null;
  titulo: string;
  descricao: string;
  origem: string;
  situacao: string;
  contabiliza: boolean;
  devido: number;
  pago: number;
  aberto: number;
};

export function podeExportarContas(acesso: PoliticaAcesso): boolean {
  return (acesso.perfil === "ADMINISTRADOR" || acesso.perfil === "FINANCEIRO")
    && acessoOperacionalGlobal(acesso) && pode(acesso, "financeiro.ver") && pode(acesso, "cadastros.sensiveis")
    && pode(acesso, "relatorios.exportar");
}

function situacaoConta(linha: LinhaUnificada): string {
  if (linha.estado === "QUARENTENA") return "Dado inconsistente";
  if (linha.estado === "AUSENTE") return "Ausente na origem";
  if (linha.cancelado) return "Cancelado";
  if (!linha.contabiliza || linha.aberto == null) return "Somente consulta";
  if (linha.aberto === 0) return linha.dominio === "PAGAR" ? "Pago" : "Recebido";
  const parcial = (linha.pago ?? 0) > 0;
  if (linha.vencido) return parcial ? "Vencido · parcial" : "Vencido";
  return parcial ? "Parcial" : "Em aberto";
}

/** A seleção do relatório substitui o mês da tela. Um conjunto vazio inclui todas as competências. */
export async function consultarContas(
  dominio: "PAGAR" | "RECEBER",
  competencias: readonly string[],
  params: URLSearchParams,
): Promise<LinhaConta[]> {
  if ((dominio !== "PAGAR" && dominio !== "RECEBER") || !podeExportarContas(await acessoAtual())) notFound();

  const estado = params.get("estado") ?? "";
  const situacao = params.get("situacao");
  const vencidos = params.get("vencidos") === "1";
  const lista = await listarTitulosFinanceiros({
    dominio,
    estado: ["ATIVO", "QUARENTENA", "AUSENTE"].includes(estado) ? estado : undefined,
    q: params.get("q") ?? "",
    de: params.get("de") ?? "",
    ate: params.get("ate") ?? "",
    papel: params.get("papel") || undefined,
    vencidos,
    situacao: !vencidos && (situacao === "aberto" || situacao === "quitado") ? situacao : undefined,
  }, new Set(competencias));

  // Consulta em lote apenas a referência externa dos títulos autorizados.
  // O UUID é a chave interna do Brisa e não identifica o título na tela do Widesys.
  const ids = lista.itens.filter(item => item.origem === "WIDESYS").map(item => item.origemId);
  const referencias = ids.length ? await prisma.tituloFinanceiroLegado.findMany({
    where: { origem: "WIDESYS", id: { in: ids } },
    select: { id: true, legadoId: true },
  }) : [];
  const referenciaPorId = new Map(referencias.map(ref => [ref.id, ref.legadoId]));

  // A consulta já considera as baixas locais e as da fonte. Não desdobrar por baixa ou rateio.
  return lista.itens.map(linha => ({
    id: linha.origem === "WIDESYS" ? referenciaPorId.get(linha.origemId) ?? linha.origemId : linha.origemId,
    competencia: mesOperacionalUnificado(linha),
    vencimento: linha.vencimento ?? null,
    dataPagamento: (linha.pago ?? 0) > 0 ? linha.data ?? null : null,
    titulo: linha.titulo,
    descricao: linha.descricao,
    origem: origensDoRegistro(linha).map(origem => ROTULOS_ORIGEM_DADOS[origem]).join(" / "),
    situacao: situacaoConta(linha),
    contabiliza: linha.contabiliza,
    devido: linha.valor ?? 0,
    pago: linha.pago ?? 0,
    aberto: linha.aberto ?? 0,
  }));
}
