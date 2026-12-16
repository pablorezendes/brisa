import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { montarPolitica } from "../acesso/politica";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { movimentoCaixaRestrito } from "../despesas/sigilo-caixa";
import { despesaRestritaPorVinculo } from "../despesas/sigilo-vinculos";
import { dataLancamentoValida, idLancamentoValido } from "../dominio/lancamento-manual";
import { hojeISO } from "../dominio/periodo";
import { filtroGovernanca, recursoEstaAtivo } from "../governanca/filtros";
import { fonteLancamentoCaixa } from "../unificacao/fontes";
import { apurarBaixasWidesysLocais } from "../unificacao/recebimentos-widesys-locais";
import { FORMAS_PAGAMENTO, temAcessoPagamento, type EstadoPagamento } from "./regras";

type Entrada = {
  tituloId: string; id: string; saldoEsperado: number;
  valor: number; dataPagamento: string; via: string;
  somenteVincular: boolean; escolha: string; assinatura: string;
};
type Resultado = EstadoPagamento & { concluido?: "NOVO" | "VINCULADO" | "REPETIDO" };
const indisponivel = { erro: "Conta indisponível para pagamento. Atualize a lista e confira seu acesso." };

async function saidasLivres(tx: Prisma.TransactionClient, valor: number, data: string) {
  const saidas = await tx.lancamentoCaixa.findMany({
    where: {
      tipo: "SAIDA", criadoManualBrisa: true, valor, data, mesReferencia: data.slice(0, 7),
      recebimentoManualId: null, importacoesPlanilha: { none: {} }, despesaDocumento: null,
      baixaContaReceberContratoLegado: null, recebimentoWidesysLocal: null,
      ...await filtroGovernanca(tx, "CAIXA"),
    },
    select: { id: true, data: true, tipo: true, valor: true, mesReferencia: true, descricao: true, categoria: true, centroCusto: true, caixaOrigem: true, cliente: true, local: true },
    orderBy: { id: "asc" },
  });
  if (!saidas.length) return [];
  const decisoes = await tx.unificacaoRegistro.findMany({
    where: { chave: { in: saidas.map(s => "BRISA:MOVIMENTO:" + s.id) } },
    select: { origemId: true, status: true, hashFonte: true },
  });
  const porId = new Map(decisoes.map(d => [d.origemId, d]));
  return saidas.filter(s => {
    const decisao = porId.get(s.id);
    return (!decisao || (decisao.status === "ATIVO" && decisao.hashFonte === fonteLancamentoCaixa(s).hash))
      && !movimentoCaixaRestrito(s);
  });
}

// RecebimentoWidesysLocal é o nome físico do vínculo de baixa. O escopo do
// título define a direção do caixa, mesmo com IDs externos iguais nos dois lados.
export async function pagarTituloWidesys(db: PrismaClient, usuarioId: string, entrada: Entrada): Promise<Resultado> {
  const { tituloId, id, valor, dataPagamento, via, saldoEsperado, escolha, somenteVincular } = entrada;
  if (!idLancamentoValido(id) || !/^[a-zA-Z0-9_-]{1,160}$/.test(tituloId)) return indisponivel;
  if (!Number.isSafeInteger(valor) || valor <= 0 || valor > 2147483647) return { erro: "Informe um valor maior que zero." };
  if (!dataLancamentoValida(dataPagamento) || dataPagamento > hojeISO()) return { erro: "Informe a data em que o pagamento foi feito, até hoje." };
  if (!Object.hasOwn(FORMAS_PAGAMENTO, via)) return { erro: "Selecione a forma de pagamento." };
  const chave = `WIDESYS:PAGAR:${tituloId}`;
  try {
    return await db.$transaction(async (tx): Promise<Resultado> => {
      const usuario = await tx.usuario.findUnique({ where: { id: usuarioId }, select: {
        id: true, perfil: true, ativo: true, acessoGlobal: true, permissoesExtras: true, permissoesNegadas: true,
        papelAcesso: { select: { ativo: true, permissoes: true } }, regrasAcesso: { select: { tipo: true, recursoId: true, efeito: true } },
      } });
      const acesso = usuario && montarPolitica(usuario);
      if (!acesso || !temAcessoPagamento(acesso) || !await recursoEstaAtivo(tx, "TITULO", chave)) return indisponivel;
      const titulo = await tx.tituloFinanceiroLegado.findFirst({
        where: { id: tituloId, origem: "WIDESYS", escopo: "TITULO_PAGAR", natureza: "PAGAR" },
        select: {
          id: true, legadoId: true, escopo: true, competencia: true, vencimento: true, valorDevido: true,
          valorPago: true, valorAberto: true, planoContaRotulo: true, tipoCobrancaRotulo: true, numeroDocumento: true, pessoaLegadoId: true,
          statusImportacao: true, situacaoNormalizada: true, recebimentosLocais: { orderBy: [{ criadoEm: "asc" }, { id: "asc" }] },
        },
      });
      if (!titulo) return indisponivel;
      const locais = titulo.recebimentosLocais;
      const documento = await tx.despesaDocumento.findUnique({ where: { origemChave: chave }, select: { restrita: true, lancamentoCaixaId: true } });
      const restrito = documento?.restrita || locais.some(b => b.restrito)
        || contemComissaoRestrita([titulo.planoContaRotulo, titulo.tipoCobrancaRotulo])
        || await despesaRestritaPorVinculo(tx, chave);
      if (restrito && acesso.perfil !== "ADMINISTRADOR") return indisponivel;
      const vincular = escolha && escolha !== "NOVA" ? escolha : null;
      const anterior = locais.find(b => b.id === id);
      if (anterior) {
        if (anterior.usuarioId === usuarioId && anterior.valor === valor && anterior.dataPagamento === dataPagamento
          && anterior.via === via && anterior.lancamentoCaixaId === (vincular ?? id)) return { concluido: "REPETIDO" };
        return { erro: "Este formulário já foi usado. Reabra a conta para conferir o saldo." };
      }
      if (documento?.lancamentoCaixaId || !["STAGING", "RECONCILIADO", "PROMOVIDO"].includes(titulo.statusImportacao)
        || !["PENDENTE", "PARCIAL", "VENCIDO"].includes(titulo.situacaoNormalizada)
        || !titulo.valorDevido || titulo.valorDevido < 0 || !titulo.valorAberto || titulo.valorAberto < 0) {
        return { erro: "Esta conta não está disponível para baixa. Confira a situação e o saldo atual." };
      }
      if (await tx.importacaoLegadoLote.findFirst({ where: { origem: "WIDESYS", status: "PROCESSANDO" }, select: { id: true } })) {
        return { erro: "Aguarde a importação do Widesys terminar e confira o saldo novamente." };
      }
      const mes = dataPagamento.slice(0, 7);
      const competencia = titulo.competencia?.slice(0, 7) || titulo.vencimento?.slice(0, 7);
      if (await tx.fechamentoMensal.findFirst({ where: { mesLancamento: { in: competencia ? [mes, competencia] : [mes] } }, select: { mesLancamento: true } })) {
        return { erro: "O mês da despesa ou do pagamento está fechado." };
      }

      const origem = { origem: "WIDESYS", tituloEscopo: titulo.escopo, tituloLegadoId: titulo.legadoId };
      const importadas = await tx.baixaFinanceiraLegado.findMany({ where: { ...origem, escopo: "BAIXA_PAGAR" }, select: {
        id: true, escopo: true, tituloEscopo: true, tituloLegadoId: true, movimentoLegadoId: true, importadoEm: true,
        statusImportacao: true, estornada: true, valor: true, dataPagamento: true, forma: true,
      } });
      const movimentos = await tx.movimentoFinanceiroLegado.findMany({ where: { ...origem, natureza: "SAIDA", statusImportacao: { notIn: ["AUSENTE_NA_FONTE", "QUARENTENA"] } }, select: {
        legadoId: true, tituloEscopo: true, tituloLegadoId: true, importadoEm: true, natureza: true, statusImportacao: true, dataMovimento: true, valor: true,
      } });
      const posicao = apurarBaixasWidesysLocais([titulo], locais, importadas, movimentos).porTitulo.get(tituloId);
      const pagas = importadas.filter(b => !b.estornada && !["AUSENTE_NA_FONTE", "QUARENTENA"].includes(b.statusImportacao));
      const pagoOrigem = titulo.valorPago ?? titulo.valorDevido - titulo.valorAberto;
      const semBaixa = movimentos.filter(m => !pagas.some(b => b.movimentoLegadoId === m.legadoId));
      const saidasOrigem = pagas.reduce((s, b) => s + (b.valor ?? 0), 0) + semBaixa.reduce((s, m) => s + Math.abs(m.valor ?? 0), 0);
      if (posicao?.revisarOrigem || pagoOrigem < 0 || saidasOrigem > pagoOrigem || semBaixa.some(m => locais.length && m.importadoEm > locais[0].criadoEm)) {
        return { erro: "Há uma divergência entre as baixas e o saldo do Widesys. Confira os pagamentos antes de prosseguir." };
      }
      const saldo = posicao?.aberto ?? titulo.valorAberto;
      if (saldo !== saldoEsperado) return { erro: "O saldo mudou. Feche e reabra a conta para conferir os pagamentos." };
      if (valor > saldo) return { erro: "O pagamento ultrapassa o saldo em aberto." };

      const livres = await saidasLivres(tx, valor, dataPagamento);
      const repeticao = [...locais, ...pagas].some(b => b.valor === valor && b.dataPagamento === dataPagamento)
        || semBaixa.some(m => Math.abs(m.valor ?? 0) === valor && m.dataMovimento === dataPagamento);
      if (somenteVincular && !livres.length) return { erro: "Nenhuma saída avulsa disponível com essa data e esse valor. Confira os dados no caixa." };
      const assinatura = createHash("sha256").update(JSON.stringify([tituloId, usuarioId, id, valor, dataPagamento, via, saldo, livres, repeticao])).digest("hex");
      if (livres.length || repeticao || escolha || entrada.assinatura) {
        if (entrada.assinatura !== assinatura || (!vincular && (escolha !== "NOVA" || somenteVincular)) || (vincular && !livres.some(s => s.id === vincular))) {
          if (!livres.length && !repeticao) return { erro: "A saída mudou ou já foi vinculada. Reabra a conta para conferir." };
          return { coincidencias: { assinatura, repeticao, opcoes: livres.map(s => ({
            id: s.id, descricao: [s.descricao || s.categoria || "Saída", s.caixaOrigem || s.centroCusto, s.id.slice(0, 8)].join(" · "),
          })) } };
        }
      }
      if (!vincular) {
        const fornecedor = !restrito && titulo.pessoaLegadoId ? await tx.pessoa.findUnique({
          where: { origem_legadoId: { origem: "WIDESYS", legadoId: titulo.pessoaLegadoId } }, select: { nome: true },
        }) : null;
        const documento = !restrito && titulo.numeroDocumento && titulo.numeroDocumento !== titulo.legadoId
          ? "Doc. " + titulo.numeroDocumento : null;
        await tx.lancamentoCaixa.create({ data: {
          id, mesReferencia: mes, centroCusto: "GERAL", tipo: "SAIDA", valor, data: dataPagamento, criadoManualBrisa: true,
          descricao: [restrito ? "Pagamento restrito" : fornecedor?.nome || "Pagamento", "Widesys #" + titulo.legadoId, documento, via].filter(Boolean).join(" · "),
          categoria: titulo.planoContaRotulo,
        } });
      }
      const primeira = locais[0];
      await tx.recebimentoWidesysLocal.create({ data: {
        id, tituloId, usuarioId, valor, via, dataPagamento, restrito, lancamentoCaixaId: vincular ?? id, criadoEm: new Date(),
        valorDevidoOrigemNaBaixa: primeira?.valorDevidoOrigemNaBaixa ?? titulo.valorDevido,
        valorPagoOrigemNaBaixa: primeira?.valorPagoOrigemNaBaixa ?? pagoOrigem,
        valorAbertoOrigemNaBaixa: primeira?.valorAbertoOrigemNaBaixa ?? titulo.valorAberto,
      } });
      return { concluido: vincular ? "VINCULADO" : "NOVO" };
    }, { maxWait: 5000, timeout: 15000 });
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034", "P1008", "P2028"].includes(erro.code)) {
      return { erro: "O caixa ou a conta foi atualizado. Reabra a conta para conferir o saldo antes de prosseguir." };
    }
    throw erro;
  }
}
