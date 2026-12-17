import type { Prisma } from "@prisma/client";
import { dataValida } from "../dominio/periodo";
import { filtrarFontesGovernadas } from "../governanca/filtros";
import { perfilPodeVerComissoes } from "../permissoes-comissoes";
import { carregarDadosFontesUnificacao, derivarFontesUnificacao } from "../unificacao/fontes";
import { projetarFinanceiroWidesys } from "../unificacao/projecao-widesys";
import { apurarBaixasWidesysLocais } from "../unificacao/recebimentos-widesys-locais";

export type MovimentoOfx = {
  chave: string;
  data: string;
  valor: number;
  descricao: string;
  contaId: string | null;
  contaIncompativel?: boolean;
};

// Conservar o dígito, inclusive quando a origem separa o número com hífen.
export const normalizarNumeroOfx = (s: string) => s.toUpperCase().replace(/[.\s/-]/g, "").replace(/^0+(?=\d)/, "");

// Contas que só diferem na máscara são ambíguas se ambas existirem no Brisa.
function identidadeBancaria(banco: string, agencia: string, numero: string) {
  const campos = [banco, agencia, numero].map(normalizarNumeroOfx);
  return /^[1-9]\d*$/.test(campos[0]) && campos.slice(1).every(v => /^\d+X?$/.test(v)) ? campos.join(":") : null;
}

function identidadeDoCatalogo(snapshot: string) {
  try {
    const controles: unknown = JSON.parse(snapshot)?.raw?.controls;
    if (!Array.isArray(controles)) return null;
    const campo = (nome: string) => {
      const registros = controles.filter(c => c?.id === "jform_" + nome && c.name === `jform[${nome}]`);
      return registros.length === 1 && typeof registros[0].value === "string" ? registros[0].value as string : "";
    };
    return identidadeBancaria(campo("banco_id"), campo("numero_agencia"), campo("numero_conta"));
  } catch {
    return null;
  }
}

/** Somente leitura. O chamador autoriza a carteira e mantém a mesma transação
 * para a pesquisa e a confirmação. OFX vincula o caixa já apurado, nunca baixa títulos. */
export async function lerCaixaBancario(db: Prisma.TransactionClient, perfil: string) {
  if (perfil !== "ADMINISTRADOR" && perfil !== "FINANCEIRO") throw new Error("Acesso ao caixa negado.");
  const [dados, decisoes, governados, contas, catalogo, legados, despesas] = await Promise.all([
    carregarDadosFontesUnificacao(db, undefined, false),
    db.unificacaoRegistro.findMany(),
    db.recursoGovernado.findMany({ select: { tipo: true, origemId: true, status: true } }),
    db.contaBancaria.findMany({ select: {
      id: true, ativa: true, apelido: true, codigoBanco: true, agencia: true, numero: true,
      configuracaoCobrancaSicoob: { select: { contaLiquidacaoLegadoId: true, sistemaOrigem: true } },
    } }),
    db.catalogoLegadoRegistro.findMany({
      where: { origem: "WIDESYS", modulo: "contas" },
      select: { legadoId: true, label: true, status: true, snapshot: true },
    }),
    db.movimentoFinanceiroLegado.findMany({
      where: { origem: "WIDESYS" }, select: { id: true, contaBancariaLegadoId: true },
    }),
    db.despesaDocumento.findMany({
      where: { lancamentoCaixaId: { not: null }, contaBancariaId: { not: null } },
      select: { lancamentoCaixaId: true, contaBancariaId: true },
    }),
  ]);
  const fontes = filtrarFontesGovernadas(await derivarFontesUnificacao(dados, false), governados);
  const { linhas } = projetarFinanceiroWidesys(fontes, decisoes);
  const restritas = new Set(linhas.filter(l => l.restrito).map(l => l.chave));
  const administrador = perfilPodeVerComissoes(perfil);

  const inativas = new Set(governados.filter(g => g.tipo === "CONTA" && g.status !== "ATIVO").map(g => g.origemId));
  const ativas = new Set(contas.filter(c => c.ativa && !inativas.has(c.id)).map(c => c.id));
  const porIdentidade = Map.groupBy(contas, c => identidadeBancaria(c.codigoBanco, c.agencia, c.numero));
  const porLayout = Map.groupBy(contas, c => {
    const layout = c.configuracaoCobrancaSicoob;
    return layout?.sistemaOrigem === "WIDESYS" && layout.contaLiquidacaoLegadoId
      ? String(layout.contaLiquidacaoLegadoId) : null;
  });
  const porLegado = new Map<string, string>();
  for (const [id, grupo] of porLayout) if (id && grupo.length === 1) porLegado.set(id, grupo[0].id);
  for (const c of catalogo) {
    const chave = c.status === "STAGING" && identidadeDoCatalogo(c.snapshot);
    const candidatas = chave ? porIdentidade.get(chave) : null;
    const layouts = porLayout.get(c.legadoId);
    // Quando as duas evidências existem, divergência exige correção cadastral.
    if (candidatas?.length === 1 && (!layouts || (layouts.length === 1 && layouts[0].id === candidatas[0].id))) {
      porLegado.set(c.legadoId, candidatas[0].id);
    } else {
      porLegado.delete(c.legadoId);
    }
  }
  const porMovimento = new Map(legados.map(m => [m.id, porLegado.get(m.contaBancariaLegadoId ?? "") ?? null]));
  const porCaixa = new Map(despesas.map(d => [d.lancamentoCaixaId, d.contaBancariaId]));
  // Uma baixa registrada aqui e posteriormente espelhada no Widesys conserva
  // a chave do caixa local. A conta vem do movimento identificado na captura.
  if (dados.recebimentosWidesysLocais.length) {
    const { localPorBaixaRepetida } = apurarBaixasWidesysLocais(
      dados.titulos, dados.recebimentosWidesysLocais, dados.baixas, dados.movimentos,
    );
    const caixas = new Map(dados.recebimentosWidesysLocais.map(b => [b.id, b.lancamentoCaixaId]));
    const movimentos = new Map(dados.movimentos.map(m => [m.legadoId, m.id]));
    for (const baixa of dados.baixas) {
      const local = localPorBaixaRepetida.get(baixa.id);
      const caixa = local && caixas.get(local);
      if (!caixa || !baixa.movimentoLegadoId) continue;
      const conta = porMovimento.get(movimentos.get(baixa.movimentoLegadoId) ?? "") ?? null;
      porCaixa.set(caixa, porCaixa.has(caixa) && porCaixa.get(caixa) !== conta ? null : conta);
    }
  }
  const visiveis = linhas.filter(l => l.dominio === "MOVIMENTO" && l.contabiliza
    && (l.natureza === "ENTRADA" || l.natureza === "SAIDA")
    && (administrador || (!l.restrito && !(l.tituloChave && restritas.has(l.tituloChave)))));
  return { visiveis, porMovimento, porCaixa, ativas, contas, porLegado, catalogo, legados, dados };
}

export async function movimentosParaConciliar(db: Prisma.TransactionClient, perfil: string): Promise<MovimentoOfx[]> {
  if (perfil !== "ADMINISTRADOR" && perfil !== "FINANCEIRO") return [];
  const { visiveis, porMovimento, porCaixa, ativas } = await lerCaixaBancario(db, perfil);
  const resultado: MovimentoOfx[] = [];
  for (const l of visiveis) {
    if (!l.valor || !dataValida(l.data)) continue;
    // Sem conta no lançamento avulso, a escolha precisa ser explícita. Com
    // conta desconhecida da origem, nunca oferecer em outra conta por valor.
    const conta = l.origem === "WIDESYS" ? porMovimento.get(l.origemId) ?? null : porCaixa.get(l.origemId);
    const invalida = conta !== undefined && (!conta || !ativas.has(conta));
    resultado.push({
      chave: l.chave, data: l.data, descricao: l.titulo,
      valor: l.natureza === "SAIDA" ? -l.valor : l.valor,
      contaId: invalida ? null : conta ?? null,
      ...(invalida ? { contaIncompativel: true } : {}),
    });
  }
  return resultado;
}
