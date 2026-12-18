import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { contemComissaoRestrita } from "@/lib/despesas/sigilo";
import { camposPagadorPendentes, totalDevido } from "@/lib/dominio/boletos";
import { dataValida, hojeISO } from "@/lib/dominio/periodo";
import { resolverPoliticaEmissaoSicoob } from "@/lib/dominio/politica-cobranca-sicoob";
import { documentoFiscal } from "@/lib/fiscal/dominio";
import { carregarProtecaoFinanceira, impedimentoGeracaoUnificada, impedimentoRecebimentoUnificado } from "@/lib/unificacao/protecao-financeira";

type Item = {
  id: string;
  versao: string;
  unidade: string;
  pagador: string;
  vencimento: string;
  total: number;
  bloqueio: string | null;
  protesto: string;
};
type Fila = { aviso: string | null; conta: { id: string; apelido: string } | null; itens: Item[] };

function indisponivel(aviso: string): Fila {
  return { aviso, conta: null, itens: [] };
}

/** Apenas a primeira emissão. Recalcula o que foi apresentado antes de invocar
 * o serviço, que também verifica os vínculos dentro da reserva transacional. */
export async function filaBoletosAluguel(db: Prisma.TransactionClient, mes: string,
  api: { configurado: boolean; ambiente: string }): Promise<Fila> {
  if (process.env.SICOOB_BOLETOS_ALUGUEL !== "1" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes))
    return indisponivel("Emissão indisponível.");
  if (!api.configurado || api.ambiente !== "producao")
    return indisponivel("A emissão de aluguéis exige a integração Sicoob configurada em produção.");

  const [contas, fechado, importando, governados] = await Promise.all([
    db.contaBancaria.findMany({
      where: { ativa: true, integracaoHabilitada: true, codigoBanco: "756" }, take: 2,
      select: { id: true, apelido: true, ambiente: true, boletosHabilitados: true, numeroCliente: true, codigoModalidade: true,
        numeroContaCorrenteApi: true, codigoEspecieDocumento: true, numeroContratoCobranca: true,
        configuracaoCobrancaSicoob: { select: { aceite: true, toleranciaPagamentoDias: true, diasProtesto: true,
          protestoEmDiasUteis: true, mensagens: true } } },
    }),
    db.fechamentoMensal.findUnique({ where: { mesLancamento: mes }, select: { id: true } }),
    db.importacaoLegadoLote.findFirst({ where: { origem: "WIDESYS", status: "PROCESSANDO" }, select: { id: true } }),
    db.recursoGovernado.findMany({ where: { status: { not: "ATIVO" } }, select: { tipo: true, origemId: true } }),
  ]);
  if (fechado) return indisponivel("Esta competência está fechada.");
  if (importando) return indisponivel("Aguarde a conclusão da importação do Widesys para conferir as cobranças.");
  const inativos = new Set(governados.map(g => g.tipo + ":" + g.origemId));
  const conta = contas[0];
  if (contas.length !== 1 || !conta?.boletosHabilitados || conta.ambiente !== "PRODUCAO" || inativos.has("CONTA:" + conta.id)
    || !conta.numeroCliente || !conta.codigoModalidade || !conta.numeroContaCorrenteApi || !conta.codigoEspecieDocumento)
    return indisponivel("Confira a conta emissora. É necessário um único convênio Sicoob ativo com boletos habilitados.");

  const candidatos = await db.recebimento.findMany({
    where: {
      criadoManualBrisa: true, aluguelFiscal: true, origemAgregada: false, competencia: mes, mesLancamento: mes,
      recebido: null, dataPagamento: null, valor: { gt: 0 }, iptu: { gte: 0 }, cond: { gte: 0 }, reservaEmissaoToken: null,
      boletos: { none: {} }, pagamentos: { none: {} }, entradasManuais: { none: {} },
      vencimentoManual: { gte: hojeISO(), startsWith: mes + "-" },
      contrato: { status: { in: ["ativo", "acordo"] }, locatarioId: { not: null },
        unidade: { ativo: true, empreendimento: { ativo: true } } },
    },
    select: {
      id: true, valor: true, iptu: true, cond: true, observacao: true, vencimentoManual: true, empreendimentoId: true,
      contrato: { select: {
        id: true, unidade: { select: { id: true, identificacao: true, empreendimentoId: true, empreendimento: { select: { nome: true } } } },
        locatario: { select: { id: true, nome: true, cpfCnpj: true, email: true, cep: true, bairro: true, cidade: true, uf: true,
          endereco: true, numeroEndereco: true, complementoEndereco: true, pessoa: { select: { id: true, ativo: true } } } },
      } },
    },
    orderBy: [{ vencimentoManual: "asc" }, { id: "asc" }],
  });
  const itens: Item[] = [];
  if (candidatos.length) {
    const [protecao, importados] = await Promise.all([
      carregarProtecaoFinanceira(db),
      // A exclusão local não cancela um boleto externo. Inclua títulos
      // Widesys ocultos da operação e ainda presentes na origem.
      db.tituloFinanceiroLegado.findMany({
        where: { origem: "WIDESYS", escopo: "TITULO_RECEBER", natureza: "RECEBER",
          statusImportacao: { not: "AUSENTE_NA_FONTE" }, situacaoNormalizada: { not: "CANCELADO" },
          OR: [{ competencia: { startsWith: mes } }, { vencimento: { startsWith: mes + "-" } }] },
        select: { valorDevido: true, vencimento: true },
      }),
    ]);
    const chavesImportadas = new Set(importados.map(t => t.vencimento + ":" + t.valorDevido));
    for (const r of candidatos) {
      const { unidade, locatario: pagador } = r.contrato;
      const vencimento = r.vencimentoManual;
      if (!pagador || !dataValida(vencimento) || contemComissaoRestrita(r.observacao)
        || unidade.empreendimentoId !== r.empreendimentoId || (pagador.pessoa && (!pagador.pessoa.ativo || inativos.has("PESSOA:" + pagador.pessoa.id)))
        || ["TITULO:BRISA:RECEBER:" + r.id, "CONTRATO:" + r.contrato.id, "UNIDADE:" + unidade.id,
          "EMPREENDIMENTO:" + r.empreendimentoId, "LOCATARIO:" + pagador.id].some(chave => inativos.has(chave))) continue;
      const total = totalDevido(r);
      let bloqueio: string | null = null;
      const pendencias = camposPagadorPendentes(pagador);
      if (pendencias.length) bloqueio = "Complete o cadastro do inquilino. Faltam " + pendencias.map(p => p.rotulo).join(", ") + ".";
      else {
        try { documentoFiscal(pagador.cpfCnpj); } catch { bloqueio = "Confira o CPF ou CNPJ do inquilino."; }
      }
      if (impedimentoRecebimentoUnificado(protecao, r.id, "EMITIR") || impedimentoGeracaoUnificada(protecao, r.contrato.id, mes)
        || chavesImportadas.has(vencimento + ":" + total)
        || protecao.fontes.some(f => f.dominio === "RECEBER" && f.competencia === mes && f.origemId !== r.id
          && f.contratoChave === "BRISA:CONTRATO:" + r.contrato.id && f.valor === total && !f.cancelado))
        bloqueio = "Confira as cobranças do contrato e do Widesys antes de emitir. Há outro lançamento ou um vínculo a verificar.";
      let protesto = "";
      try {
        const { politica } = resolverPoliticaEmissaoSicoob(conta.configuracaoCobrancaSicoob, vencimento);
        protesto = politica.codigoProtesto === 3 ? "Sem protesto" : "Protesto em " + politica.numeroDiasProtesto
          + (politica.codigoProtesto === 2 ? " dias úteis" : " dias corridos");
      } catch { bloqueio = "Confira as regras de cobrança no convênio Sicoob."; }
      const versao = createHash("sha256").update(JSON.stringify([conta, mes, r])).digest("hex");
      itens.push({ id: r.id, versao, vencimento, total, pagador: pagador.nome,
        unidade: unidade.empreendimento.nome + " · " + unidade.identificacao, bloqueio, protesto });
    }
  }
  return { aviso: null, conta: { id: conta.id, apelido: conta.apelido }, itens };
}
