import { createHash, randomUUID } from "node:crypto";
import type { OfxLinha, Prisma, PrismaClient } from "@prisma/client";
import { acessoOperacionalGlobal, pode, type PoliticaAcesso } from "../acesso/politica";
import { ErroOfx, lerOfx } from "./parser";
import { movimentosParaConciliar, normalizarNumeroOfx as numero, type MovimentoOfx } from "./movimentos";

const hash = (partes: unknown[]) => createHash("sha256").update(JSON.stringify(partes)).digest("hex");
const contaSelect = { id: true, apelido: true, codigoBanco: true, agencia: true, numero: true, ativa: true } as const;
type Conta = Prisma.ContaBancariaGetPayload<{ select: typeof contaSelect }>;
const identidadeConta = (c: Conta) => hash([numero(c.codigoBanco), numero(c.agencia), numero(c.numero)]);
const assinatura = (m: MovimentoOfx) => hash([m.chave, m.data, m.valor, m.contaId, m.descricao]);

/** Um lançamento avulso só herda a conta de um vínculo confirmado e ainda vigente.
 * Extratos sobrepostos devem apontar para a mesma conta e não geram novas linhas. */
export function contaConciliada(m: MovimentoOfx, linha: Pick<OfxLinha, "movimentoHash" | "valor"> & {
  itens: { extrato: { conta: Conta; contaHash: string } }[];
}) {
  if (m.contaId || m.contaIncompativel || m.valor !== linha.valor || assinatura(m) !== linha.movimentoHash) return null;
  const id = linha.itens[0]?.extrato.conta.id;
  return id && linha.itens.every(({extrato:e}) => e.conta.id === id && e.contaHash === identidadeConta(e.conta)) ? id : null;
}
const prazo = { maxWait: 5000, timeout: 20000 };

export function podeConciliarOfx(p: PoliticaAcesso) {
  return acessoOperacionalGlobal(p) && ["ADMINISTRADOR", "FINANCEIRO"].includes(p.perfil)
    && pode(p, "pagamentos.conciliar") && pode(p, "caixa.ver") && pode(p, "contas.ver") && pode(p, "cadastros.sensiveis");
}
function autorizar(p: PoliticaAcesso) {
  if (!podeConciliarOfx(p)) throw new ErroOfx("Sem autorização para conciliar extratos.");
}

function validarConta(contas: Conta[], id: string, arquivo: ReturnType<typeof lerOfx>) {
  const matches = contas.filter(c => numero(c.codigoBanco) === numero(arquivo.banco)
    && numero(c.numero) === numero(arquivo.conta)
    && (!arquivo.agencia || numero(c.agencia) === numero(arquivo.agencia)));
  if (matches.length !== 1 || matches[0].id !== id || !matches[0].ativa) {
    throw new ErroOfx("O banco, a agência e o número da conta do OFX precisam identificar uma única conta ativa. Confira a conta selecionada.");
  }
  return identidadeConta(matches[0]);
}

export async function importarOfx(db: PrismaClient, p: PoliticaAcesso, contaId: string, bytes: Uint8Array) {
  autorizar(p);
  const arquivo = lerOfx(bytes);
  const linhas = [...arquivo.linhas].sort((a, b) => a.data.localeCompare(b.data) || a.fitid.localeCompare(b.fitid));
  if (!linhas.length) throw new ErroOfx("O arquivo não tem movimentações.");
  return db.$transaction(async tx => {
    const contaHash = validarConta(await tx.contaBancaria.findMany({ select: contaSelect }), contaId, arquivo);
    // A identidade independe da janela, da ordem e do nome do arquivo.
    const itens = linhas.map(({ fitid, data, valor, descricao }) =>
      ({ identidade: hash([contaHash, fitid]), data, valor, descricao }));
    const digest = hash([contaHash, itens]);
    const existente = await tx.ofxExtrato.findUnique({ where: { hash: digest } });
    if (existente) {
      if (existente.contaId !== contaId) throw new ErroOfx("Já existe um extrato vinculado a outro cadastro da mesma conta.");
      return { id: existente.id, novas: 0, existentes: itens.length, repetido: true };
    }
    const antigas = await tx.ofxLinha.findMany({ where: { identidade: { in: itens.map(i => i.identidade) } } });
    const mapa = new Map(antigas.map(l => [l.identidade, l]));
    const novas = [];
    for (const item of itens) {
      const anterior = mapa.get(item.identidade);
      if (!anterior) novas.push({ ...item, id: randomUUID() });
      else if (anterior.valor !== item.valor || anterior.data !== item.data || anterior.descricao !== item.descricao)
        throw new ErroOfx("Já existe uma transação bancária com o mesmo identificador e dados diferentes. Nada foi importado. Confira o extrato no banco.");
    }
    if (novas.length) await tx.ofxLinha.createMany({ data: novas });
    const extrato = await tx.ofxExtrato.create({ data: {
      contaId, contaHash, hash: digest, de: itens[0].data, ate: itens[itens.length - 1].data, criadoPorId: p.usuarioId,
    } });
    await tx.ofxItem.createMany({ data: [...antigas, ...novas].map(i => ({ extratoId: extrato.id, linhaId: i.id })) });
    return { id: extrato.id, novas: novas.length, existentes: antigas.length, repetido: false };
  }, prazo);
}

const dias = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
function avaliar(l: OfxLinha, contaId: string, admin: boolean,
  porChave: Map<string, MovimentoOfx>, porValor: Map<number, MovimentoOfx[]>) {
  const atual = l.movimentoChave ? porChave.get(l.movimentoChave) : undefined;
  const igual = (m: MovimentoOfx) => m.contaId === contaId && m.data === l.data;
  const opcoes = l.movimentoChave ? [] : (porValor.get(l.valor) ?? [])
    .filter(m => dias(m.data, l.data) <= 7 && (admin || igual(m)))
    .sort((a, b) => Number(igual(b)) - Number(igual(a)) || dias(a.data, l.data) - dias(b.data, l.data));
  const vigente = atual && assinatura(atual) === l.movimentoHash;
  // Extratos podem conter informação de comissões até em linhas sem par.
  // Para o financeiro só apresentar o lado do caixa já autorizado e exato.
  if (!admin && (l.movimentoChave ? (!atual || !vigente || !igual(atual)) : !opcoes.length)) return null;
  const estado = l.movimentoChave ? (vigente ? "conciliado" : "revisar")
    : opcoes.length === 0 ? "semPar" : opcoes.length === 1 && igual(opcoes[0]) ? "sugestao" : "escolher";
  return {
    id: l.id, versao: l.versao, estado, data: l.data, valor: l.valor,
    descricao: admin ? l.descricao : "Movimento do extrato",
    vinculado: atual?.descricao,
    opcoes: opcoes.map(m => ({ chave: m.chave, data: m.data, descricao: m.descricao, semConta: !m.contaId, assinatura: assinatura(m) })),
  } as const;
}

async function preparar(tx: Prisma.TransactionClient, p: PoliticaAcesso, contaId: string) {
  const [movimentos, ocupados] = await Promise.all([
    movimentosParaConciliar(tx, p.perfil),
    tx.ofxLinha.findMany({ where: { movimentoChave: { not: null } }, select: { movimentoChave: true } }),
  ]);
  const vinculados = new Set(ocupados.map(o => o.movimentoChave));
  const porChave = new Map<string, MovimentoOfx>(), porValor = new Map<number, MovimentoOfx[]>();
  const admin = p.perfil === "ADMINISTRADOR";
  for (const m of movimentos) {
    if (m.contaIncompativel || (m.contaId && m.contaId !== contaId) || !m.valor) continue;
    porChave.set(m.chave, m);
    if (vinculados.has(m.chave)) continue;
    const lista = porValor.get(m.valor) ?? [];
    lista.push(m);
    porValor.set(m.valor, lista);
  }
  return {
    avaliar: (l: OfxLinha) => avaliar(l, contaId, admin, porChave, porValor),
    semVinculo: [...porChave.values()].filter(m => m.contaId === contaId && !vinculados.has(m.chave)),
  };
}

/** Lê a transação bancária uma vez mesmo que apareça em extratos sobrepostos. */
export async function relatarOfx(db: PrismaClient, p: PoliticaAcesso, de: string, ate: string) {
  autorizar(p);
  return db.$transaction(async tx => {
    const registros = await tx.ofxLinha.findMany({
      where: {data:{gte:de,lte:ate}}, orderBy:[{data:"asc"},{id:"asc"}],
      include:{itens:{select:{extrato:{select:{conta:{select:contaSelect},contaHash:true}}}}},
    });
    const contextos = new Map<string, Awaited<ReturnType<typeof preparar>>>();
    const linhas = [];
    for (const l of registros) {
      const conta = l.itens[0]?.extrato.conta;
      if (!conta || !l.itens.every(({extrato:e}) => e.conta.id === conta.id && e.contaHash === identidadeConta(conta))) {
        throw new ErroOfx("Confira a identificação da conta vinculada ao extrato.");
      }
      let contexto = contextos.get(conta.id);
      if (!contexto) {
        contexto = await preparar(tx,p,conta.id);
        contextos.set(conta.id, contexto);
      }
      const linha = contexto.avaliar(l);
      if (linha) linhas.push({conta:conta.apelido, data:l.data, valor:l.valor, descricao:linha.descricao,
        estado:linha.estado, vinculado:linha.vinculado ?? null});
    }
    return linhas;
  }, prazo);
}

export async function consultarOfx(db: PrismaClient, p: PoliticaAcesso, extratoId?: string) {
  autorizar(p);
  const [contas, extratos] = await Promise.all([
    db.contaBancaria.findMany({ where: { ativa: true }, select: contaSelect, orderBy: [{ padrao: "desc" }, { apelido: "asc" }] }),
    db.ofxExtrato.findMany({ select: { id: true, de: true, ate: true, conta: { select: contaSelect }, contaHash: true, criadoEm: true },
      orderBy: { criadoEm: "desc" } }),
  ]);
  const extrato = extratoId ? extratos.find(e => e.id === extratoId) : extratos[0];
  if (!extrato) return { contas, extratos, extrato, linhas: [], semVinculo: [] };
  if (identidadeConta(extrato.conta) !== extrato.contaHash) throw new ErroOfx("A identificação da conta mudou. Confira o cadastro bancário.");
  const [registros, contexto] = await db.$transaction(tx => Promise.all([
    tx.ofxLinha.findMany({ where: { itens: { some: { extratoId: extrato.id } } }, orderBy: [{ data: "desc" }, { id: "asc" }] }),
    preparar(tx, p, extrato.conta.id),
  ]), prazo);
  const avaliadas = registros.map(contexto.avaliar).filter(l => l !== null);
  // Se duas transações do banco disputam o mesmo movimento, nenhuma deve
  // aparecer pré-selecionada, mesmo quando há apenas um candidato no caixa.
  const sugestoes = new Map<string, number>();
  for (const l of avaliadas) {
    if (l.estado !== "sugestao") continue;
    const chave = l.opcoes[0].chave;
    sugestoes.set(chave, (sugestoes.get(chave) ?? 0) + 1);
  }
  const linhas = avaliadas.map(l => l.estado === "sugestao" && (sugestoes.get(l.opcoes[0].chave) ?? 0) > 1
    ? { ...l, estado: "escolher" as const } : l);
  const semVinculo = contexto.semVinculo.filter(m => m.data >= extrato.de && m.data <= extrato.ate);
  return { contas, extratos, extrato, linhas, semVinculo };
}

export async function decidirOfx(db: PrismaClient, p: PoliticaAcesso, op: {
  extratoId: string; linhaId: string; versao: number; acao: "CONCILIAR" | "DESFAZER"; assinatura: string; confirmarConta: boolean;
}) {
  autorizar(p);
  const mudou = () => new ErroOfx("Esta linha ou o movimento mudou. Atualize o extrato e confira novamente.");
  return db.$transaction(async tx => {
    const item = await tx.ofxItem.findUnique({
      where: { extratoId_linhaId: { extratoId: op.extratoId, linhaId: op.linhaId } },
      include: { linha: true, extrato: { include: { conta: { select: contaSelect } } } },
    });
    if (!item || item.linha.versao !== op.versao || identidadeConta(item.extrato.conta) !== item.extrato.contaHash) throw mudou();
    const { linha, extrato } = item;
    const contexto = await preparar(tx, p, extrato.contaId);
    const visivel = contexto.avaliar(linha);
    if (!visivel) throw mudou();
    let chave = linha.movimentoChave;
    const vincular = op.acao === "CONCILIAR";
    if (vincular) {
      if (chave || !extrato.conta.ativa) throw mudou();
      const candidato = visivel.opcoes.find(m => m.assinatura === op.assinatura);
      if (!candidato) throw mudou();
      if (candidato.semConta && !op.confirmarConta) throw new ErroOfx("Confirme que o lançamento pertence à conta do extrato.");
      chave = candidato.chave;
    } else if (op.acao !== "DESFAZER" || !chave) throw mudou();
    if (!chave) throw mudou();
    const alterado = await tx.ofxLinha.updateMany({
      where: { id: linha.id, versao: op.versao, movimentoChave: linha.movimentoChave },
      data: { versao: { increment: 1 }, movimentoChave: vincular ? chave : null, movimentoHash: vincular ? op.assinatura : null },
    });
    if (alterado.count !== 1) throw mudou();
    await tx.ofxEvento.create({ data: { linhaId: linha.id, acao: op.acao, usuarioId: p.usuarioId, movimentoChave: chave } });
  }, prazo);
}
