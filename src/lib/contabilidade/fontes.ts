import "server-only";
import type { Prisma } from "@prisma/client";
import { categoriaDespesa } from "../despesas/categorias";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { dataValida } from "../dominio/periodo";
import { filtrarFontesGovernadas } from "../governanca/filtros";
import { carregarDadosFontesUnificacao, chaveFonte, derivarFontesUnificacao, hashUnificacao } from "../unificacao/fontes";
import { mesOperacionalUnificado } from "../unificacao/periodo";
import { chavesRestritasUnificacao } from "../unificacao/privacidade";
import { dominioFinanceiroUnificacao, projetarFinanceiroWidesys } from "../unificacao/projecao-widesys";
import { BAIXA_ORIGEM_APOS_BRISA, MOVIMENTO_WIDESYS_BAIXA_BRISA } from "../unificacao/recebimentos-widesys-locais";
import type { LinhaUnificada } from "../unificacao/tipos";
import { cnpjValido, periodo } from "./dominio";
import type { Fato } from "./tipos";

// O livro compartilhado usa somente referências, categorias e apelidos. Não
// transportar históricos livres, documentos, dados de pagadores ou extratos.
function rotulo(valor: unknown, conta = false): string {
  if (typeof valor !== "string" || /@|:\/\/|^\s*[=+-]/.test(valor) || contemComissaoRestrita(valor)
    || valor.replace(/\D/g, "").length >= (conta ? 1 : 4)) return "";
  return valor.replace(/\s+/g, " ").trim().slice(0, 100);
}

function referencia(linha: LinhaUnificada, legado?: string) {
  const id = legado && /^\d{1,9}$/.test(legado) ? legado : hashUnificacao(linha.chave).slice(0, 10).toUpperCase();
  return `${linha.origem === "WIDESYS" ? "Widesys" : "Brisa"} · ${linha.dominio === "MOVIMENTO" ? "Mov." : "Título"} #${id}`;
}

function sugestao(tomador: string | null | undefined, cnpjs?: ReadonlySet<string>) {
  if (!tomador || !cnpjs?.size) return {};
  try {
    const cnpj = cnpjValido(tomador);
    return cnpjs.has(cnpj) ? { cnpjSugerido: cnpj } : {};
  } catch {
    return {};
  }
}

function positivo(valor: number | null | undefined): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor > 0;
}

type Titulo = Fato & { tipo: "PAGAR" | "RECEBER"; pago: number };
type Parcela = { valor: number; titulo?: Titulo; diferenca?: boolean };

/** A baixa só documenta a composição do movimento. A diferença permanece
 * no caixa, no mesmo grupo, sem aumentar a liquidação da obrigação. */
function parcelasCaixa(m: LinhaUnificada, valor: number, baixas: LinhaUnificada[], titulos: Map<string, Titulo>): Parcela[] {
  const avulso = [{ valor }];
  const dominio = m.natureza === "ENTRADA" ? "RECEBER" : "PAGAR";
  const retido = m.avisos.includes(MOVIMENTO_WIDESYS_BAIXA_BRISA);
  if (!baixas.length) {
    const titulo = !retido && m.tituloChave && titulos.get(m.tituloChave);
    return titulo && titulo.tipo === dominio && valor <= titulo.pago ? [{ titulo, valor }] : avulso;
  }
  const porTitulo = new Map<Titulo, number>();
  let soma = 0;
  for (const b of baixas) {
    const t = b.tituloChave && titulos.get(b.tituloChave);
    if (!t || t.tipo !== dominio || b.dominio !== `BAIXA_${dominio}` || b.data !== m.data
      || !positivo(b.valor) || b.estado !== "ATIVO") return avulso;
    const parcela = (porTitulo.get(t) ?? 0) + b.valor;
    if (parcela > t.pago) return avulso;
    porTitulo.set(t, parcela);
    soma += b.valor;
  }
  if (soma > valor || (soma < valor && (retido || porTitulo.size > 1))
    || (!retido && m.tituloChave && ![...porTitulo.keys()].some(t => t.chave === m.tituloChave))) return avulso;
  const parcelas: Parcela[] = Array.from(porTitulo, ([titulo, valor]) => ({ titulo, valor }));
  if (soma < valor) parcelas.push({ titulo: parcelas[0].titulo, valor: valor - soma, diferenca: true });
  return parcelas;
}

/** Projeção de leitura. O chamador autoriza a carteira integral e fornece
 * a mesma transação usada para consultar as decisões contábeis do período. */
export async function lerFatos(tx: Prisma.TransactionClient, ate: string, cnpjs?: ReadonlySet<string>): Promise<Fato[]> {
  periodo(ate);
  const [dados, decisoes, inativos, documentos, hashes, categorias] = await Promise.all([
    carregarDadosFontesUnificacao(tx, undefined, false),
    tx.unificacaoRegistro.findMany({ select: { chave: true, destinoChave: true } }),
    tx.recursoGovernado.findMany({ where: { status: { not: "ATIVO" } }, select: { tipo: true, origemId: true, status: true } }),
    tx.despesaDocumento.findMany({ select: {
      id: true, origemChave: true, origemHash: true, total: true, tomadorDocumento: true, restrita: true,
      descricao: true, categoriaCodigo: true, categoriaRotulo: true, destinoCusto: true, statusRateio: true,
      lancamentoCaixaId: true, contaBancaria: { select: { apelido: true } },
      rateios: { orderBy: { ordem: "asc" }, select: {
        ordem: true, categoria: true, descricao: true, valor: true, empreendimentoId: true, unidadeId: true,
        empreendimento: { select: { nome: true, ativo: true } }, unidade: { select: { ativo: true, empreendimentoId: true } },
      } },
    } }),
    tx.tituloFinanceiroLegado.findMany({ where: { origem: "WIDESYS", natureza: "PAGAR" }, select: { id: true, snapshotHash: true } }),
    tx.categoriaDespesa.findMany({ where: { restrita: true }, select: { codigo: true } }),
  ]);
  const fontes = (await derivarFontesUnificacao(dados, false)).filter(f => dominioFinanceiroUnificacao(f.dominio));
  const porChave = new Map(documentos.map(d => [d.origemChave ?? chaveFonte("BRISA", "PAGAR", d.id), d]));
  const idsMovimento = new Map(dados.movimentos.map(m => [m.legadoId, chaveFonte("WIDESYS", "MOVIMENTO", m.id)]));
  const restritas = new Set(categorias.map(c => c.codigo));
  const vinculos = [...decisoes];

  // O sigilo é propagado antes das exclusões, inclusive através de uma baixa
  // agrupada ou de uma decisão histórica que já não participa dos totais.
  for (const f of fontes) {
    const d = porChave.get(f.chave);
    if (d && (d.restrita || restritas.has(d.categoriaCodigo ?? "") || categoriaDespesa(d.categoriaCodigo)?.restrita
      || contemComissaoRestrita([d.descricao, d.categoriaRotulo, ...d.rateios.flatMap(r => [r.categoria, r.descricao])]))) f.restrito = true;
    if (d?.lancamentoCaixaId) vinculos.push({ chave: f.chave, destinoChave: chaveFonte("BRISA", "MOVIMENTO", d.lancamentoCaixaId) });
    if (f.tituloChave) vinculos.push({ chave: f.chave, destinoChave: f.tituloChave });
    const mov = idsMovimento.get(String(f.campos.movimento?.valor ?? ""));
    if (mov) vinculos.push({ chave: f.chave, destinoChave: mov });
  }
  const sigilosas = chavesRestritasUnificacao(fontes, vinculos);
  const ativas = filtrarFontesGovernadas(fontes.filter(f => !sigilosas.has(f.chave)), inativos);
  // Os vínculos acima servem ao sigilo. A projeção financeira vigente usa
  // a captura e a marca de lançamento manual independentemente de revisões.
  const { linhas } = projetarFinanceiroWidesys(ativas, []);
  const excluidos = new Set(inativos.map(g => `${g.tipo}:${g.origemId}`));
  const original = new Map(hashes.map(h => [h.id, h.snapshotHash]));
  const idsTitulos = new Map(dados.titulos.map(t => [t.id, t.legadoId]));
  const centros = new Map(dados.imoveis.map(i => [chaveFonte("WIDESYS", "IMOVEL", i.id), i.empreendimentoNome]));
  const centrosBrisa = new Map(dados.recebimentos.map(r => [r.id, r.empreendimento.nome]));
  const movimentos = new Map(dados.movimentos.map(m => [m.id, m.legadoId]));
  const titulos = new Map<string, Titulo>();
  const detalhes = new Map<string, LinhaUnificada[]>();
  const fatos: Fato[] = [];
  for (const l of linhas) {
    if (l.origem === "WIDESYS" && !l.cancelado && l.campos.movimento?.valor && !l.avisos.includes(BAIXA_ORIGEM_APOS_BRISA)) {
      const id = String(l.campos.movimento.valor);
      const lista = detalhes.get(id) ?? [];
      lista.push(l);
      detalhes.set(id, lista);
    }
    if (!l.contabiliza || !positivo(l.valor) || (l.dominio !== "PAGAR" && l.dominio !== "RECEBER")) continue;
    const mes = mesOperacionalUnificado(l);
    if (!mes) continue;
    const data = dataValida(l.vencimento) && l.vencimento.startsWith(mes) ? l.vencimento : `${mes}-01`;
    const doc = porChave.get(l.chave);
    const d = doc && doc.total === l.valor && (!doc.origemChave || original.get(l.origemId) === doc.origemHash) ? doc : null;
    const categoria = rotulo(d?.categoriaRotulo ?? categoriaDespesa(d?.categoriaCodigo)?.rotulo ?? l.campos.plano?.valor);
    const centro = d?.destinoCusto === "ADMINISTRADORA" ? "Administradora"
      : rotulo(l.origem === "BRISA" && !l.contaContratoLegado ? centrosBrisa.get(l.origemId) : centros.get(l.imovelChave ?? ""));
    const base = {
      chave: l.chave, grupo: l.chave, tipo: l.dominio, origem: l.origem, valor: l.valor, data, categoria, centro,
      conta: rotulo(d?.contaBancaria?.apelido ?? l.campos.conta?.valor, true), vinculo: null,
      referencia: referencia(l, l.origem === "WIDESYS" ? idsTitulos.get(l.origemId) : undefined),
      historico: l.dominio === "PAGAR" ? "Conta a pagar" : "Conta a receber",
      ...sugestao(d?.tomadorDocumento, cnpjs),
    } satisfies Fato;
    const rateios = d?.statusRateio === "CONFERIDO" && d.destinoCusto === "EMPREENDIMENTOS" ? d.rateios : [];
    const distribuir = rateios.length > 0 && rateios.every(r => positivo(r.valor) && r.empreendimento.ativo
      && !excluidos.has(`EMPREENDIMENTO:${r.empreendimentoId}`) && (!r.unidadeId || (r.unidade?.ativo
        && r.unidade.empreendimentoId === r.empreendimentoId && !excluidos.has(`UNIDADE:${r.unidadeId}`))))
      && rateios.reduce((s, r) => s + r.valor, 0) === l.valor;
    if (distribuir) base.centro = new Set(rateios.map(r => r.empreendimentoId)).size === 1 ? rotulo(rateios[0].empreendimento.nome) : "";
    titulos.set(l.chave, { ...base, pago: l.pago ?? 0 });
    if (mes > ate) continue;
    if (!distribuir) fatos.push({ ...base, historico: [base.historico, categoria].filter(Boolean).join(" · ") });
    else for (const r of rateios) {
      const item = rotulo(r.categoria) || categoria;
      fatos.push({
        ...base, chave: `${l.chave}:R:${r.ordem}`, valor: r.valor, centro: rotulo(r.empreendimento.nome),
        categoria: item, historico: [base.historico, item].filter(Boolean).join(" · "),
      });
    }
  }

  const liquidado = new Map<Titulo, number>();
  const caixa = [];
  for (const l of linhas) {
    if (!l.contabiliza || l.dominio !== "MOVIMENTO" || !positivo(l.valor)
      || (l.natureza !== "ENTRADA" && l.natureza !== "SAIDA") || !dataValida(l.data) || l.data.slice(0, 7) > ate) continue;
    const id = l.origem === "WIDESYS" ? movimentos.get(l.origemId) : undefined;
    const partes = parcelasCaixa(l, l.valor, id ? detalhes.get(id) ?? [] : [], titulos);
    caixa.push({ l, id, partes, tipo: l.natureza, data: l.data, total: l.valor } as const);
    for (const p of partes) if (p.titulo && !p.diferenca) liquidado.set(p.titulo, (liquidado.get(p.titulo) ?? 0) + p.valor);
  }
  for (const { l, id, partes: composicao, tipo, data, total } of caixa) {
    // Duas referências isoladamente plausíveis podem ultrapassar o valor pago.
    // Preservar o caixa sem sugerir uma liquidação além da registrada no título.
    const excesso = composicao.some(p => p.titulo && (liquidado.get(p.titulo) ?? 0) > p.titulo.pago);
    const partes: Parcela[] = excesso ? [{ valor: total }] : composicao;
    for (const { valor, titulo, diferenca } of partes) {
      const vinculo = diferenca ? null : titulo?.tipo ?? null;
      const sufixo = diferenca ? ":DIF" : partes.length > 1 ? `:T:${hashUnificacao(titulo?.chave).slice(0, 20)}` : "";
      const categoria = diferenca ? "Diferença a classificar" : titulo?.categoria || rotulo(l.campos.categoria?.valor);
      fatos.push({
        chave: l.chave + sufixo, grupo: titulo?.chave ?? l.chave, tipo, valor, data, origem: l.origem, vinculo,
        referencia: referencia(l, id), centro: titulo?.centro || rotulo(l.campos.centro?.valor),
        categoria,
        conta: rotulo(l.campos.conta?.valor, true) || (l.origem === "BRISA" && titulo?.origem === "BRISA" ? titulo.conta : ""),
        historico: diferenca ? "Diferença a classificar" : titulo ? `${vinculo === "PAGAR" ? "Pagamento" : "Recebimento"} · ${titulo.referencia}`
          : [tipo === "SAIDA" ? "Saída de caixa" : "Entrada de caixa", categoria].filter(Boolean).join(" · "),
        ...(titulo?.cnpjSugerido ? { cnpjSugerido: titulo.cnpjSugerido } : {}),
      });
    }
  }
  return fatos.sort((a, b) => a.data.localeCompare(b.data) || a.chave.localeCompare(b.chave));
}
