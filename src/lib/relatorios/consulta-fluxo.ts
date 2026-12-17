import "server-only";
import { notFound } from "next/navigation";
import { acessoAtual } from "../acesso/servidor";
import { podeAbrirRota, pode, type PoliticaAcesso } from "../acesso/politica";
import { prisma } from "../db";
import { baseSaldosContas } from "../consultas/caixa-periodo";
import { lerCaixaBancario } from "../ofx/movimentos";
import { contaConciliada } from "../ofx/servico";
import { dataIntervaloFinanceiro } from "../unificacao/periodo";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { apurarFluxo, lerCamposMovimento, type ContaFluxo, type MovimentoFluxo, type JanelaFluxo } from "./fluxo";

export function podeVerFluxo(a: PoliticaAcesso) {
  return ["ADMINISTRADOR","FINANCEIRO"].includes(a.perfil) && podeAbrirRota(a, "/caixa") && pode(a, "cadastros.sensiveis");
}

export async function consultarFluxo(janela: JanelaFluxo) {
  const acesso = await acessoAtual();
  if (!podeVerFluxo(acesso)) notFound();
  const admin = acesso.perfil === "ADMINISTRADOR";
  // A base e as linhas precisam pertencer à mesma fotografia, inclusive durante uma importação.
  const [banco, saldos, detalhes, conciliacoes] = await prisma.$transaction(tx => Promise.all([
    lerCaixaBancario(tx, acesso.perfil), admin ? baseSaldosContas(tx) : null,
    tx.movimentoFinanceiroLegado.findMany({
      where: { origem: "WIDESYS", dataMovimento: { gte: janela.de, lte: janela.ate } },
      select: { id: true, snapshot: true },
    }),
    tx.ofxLinha.findMany({
      where: { movimentoChave: { startsWith: "BRISA:MOVIMENTO:" } },
      select: { movimentoChave: true, movimentoHash: true, valor: true,
        itens: { select: { extrato: { select: { contaHash: true, conta: { select: {
          id: true, apelido: true, codigoBanco: true, agencia: true, numero: true, ativa: true,
        } } } } } } },
    }),
  ]), { timeout: 60000 });
  const contas = new Map<string, ContaFluxo>();
  contas.set("todas", { id: "todas", nome: "Todas as contas", base: saldos?.consolidado.anterior ?? null });
  const iniciais = new Map(saldos?.contas.map(c => [c.id, c.anterior]));
  const locais = new Map(banco.contas.map(c => [c.id, c.apelido]));
  const porLocal = Map.groupBy([...banco.porLegado], ([,id]) => id);
  function cadastrar(id: string, nome: string, base: number | null) {
    if (!contas.has(id)) contas.set(id, {id, nome, base});
  }
  for (const c of banco.catalogo) {
    if (c.status === "STAGING") cadastrar("w-" + c.legadoId, c.label?.trim() || "Conta " + c.legadoId, iniciais.get(c.legadoId) ?? null);
  }

  const ids = new Map(banco.legados.map(m => [m.id, m.contaBancariaLegadoId]));
  const origem = new Map(banco.dados.movimentos.map(m => [m.id, m]));
  const complemento = new Map(detalhes.map(m => [m.id, m.snapshot]));
  const despesas = new Map(banco.dados.despesas.filter(d => d.lancamentoCaixaId).map(d => [d.lancamentoCaixaId, d]));
  const vias = new Map(banco.dados.recebimentosWidesysLocais.map(b => [b.lancamentoCaixaId, b.via]));
  const movimentos: MovimentoFluxo[] = [];
  const vinculadas = new Map(conciliacoes.map(l => [l.movimentoChave, l]));
  for (const l of banco.visiveis) {
    const data = dataIntervaloFinanceiro(l);
    if (!data || l.valor == null) continue;
    const importado = l.origem === "WIDESYS";
    const m = importado ? origem.get(l.origemId) : undefined;
    const valor = l.natureza === "SAIDA" ? -l.valor : l.valor;
    const vinculo = vinculadas.get(l.chave);
    const nativa = importado ? null : banco.porCaixa.has(l.origemId) ? banco.porCaixa.get(l.origemId)
      : vinculo && contaConciliada({chave:l.chave, data, valor, descricao:l.titulo, contaId:null}, vinculo);
    const correspondencias = nativa ? porLocal.get(nativa) : null;
    const legado = importado ? ids.get(l.origemId) : correspondencias?.length === 1 ? correspondencias[0][0] : null;
    const conta = legado ? "w-" + legado : nativa ? "b-" + nativa : "sem";
    const nome = legado ? m?.contaBancariaRotulo || "Conta " + legado
      : nativa ? locais.get(nativa) || "Conta Brisa" : "Sem conta vinculada";
    const snapshot = m && complemento.get(m.id);
    const extra = snapshot ? lerCamposMovimento(snapshot) : null;
    const despesa = importado ? null : despesas.get(l.origemId);
    const pessoa = extra?.pessoa ?? despesa?.fornecedorNome ?? m?.descricao ?? (!m ? l.titulo : null);
    const plano = l.campos.categoria?.valor?.toString() ?? null;
    const documento = m?.documento ?? despesa?.numero ?? null;
    const forma = extra?.forma ?? despesa?.pagamentoVia ?? (!m ? vias.get(l.origemId) : null) ?? null;
    if (!admin && contemComissaoRestrita([pessoa, plano, documento, forma])) continue;
    cadastrar(conta, nome, null);
    movimentos.push({
      id: m?.legadoId ?? l.origemId, data, hora: extra?.hora ?? "", conta, plano, pessoa, documento, forma,
      valor,
    });
  }
  const escolhida = contas.get(janela.conta);
  if (!escolhida) return null;
  const fluxo = apurarFluxo(movimentos, escolhida, janela);
  const aviso = !admin ? "Somente movimentos autorizados. Saldos bancários disponíveis ao administrador."
    : escolhida.base === null ? "Saldo inicial indisponível. Confira o vínculo e a captura das contas na mesma data dos movimentos."
    : "";
  return {
    ...fluxo, janela, conta: escolhida.nome, aviso,
    contas: Array.from(contas.values()).map(({id, nome}) => ({ id, nome })),
    linhas: fluxo.linhas.map(m => ({ ...m, contaChave: m.conta, conta: contas.get(m.conta)!.nome })),
  };
}
export type FluxoConsultado = NonNullable<Awaited<ReturnType<typeof consultarFluxo>>>;
