import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { lerOperacaoUnificada } from "../unificacao/servico";
import { pagarTituloWidesys } from "./servico";

type Entrada = Parameters<typeof pagarTituloWidesys>[2];
const prefixo = "brisa-baixa-pagar-";
const diretorio = mkdtempSync(join(tmpdir(), prefixo));
const arquivoModelo = join(diretorio, "modelo.db");
const banco = (arquivo: string) => new PrismaClient({ datasourceUrl: `file:${arquivo.replaceAll("\\", "/")}` });
let db: PrismaClient;
let arquivo: string;
const captura = { capturadoEm: new Date("2025-01-04T18:00:00Z"), snapshot: "{}", snapshotHash: "sintetico" };
const titulo = {
  ...captura, id: "titulo", legadoId: "42", ultimoItemId: "item-titulo", natureza: "PAGAR", escopo: "TITULO_PAGAR",
  competencia: "2025-01", vencimento: "2025-01-30", valorDevido: 10000, valorPago: 0, valorAberto: 10000,
  situacaoNormalizada: "PENDENTE", planoContaRotulo: "Manutenção",
};
const tituloChave = "WIDESYS:PAGAR:titulo";
const avulsa = { tipo: "SAIDA", valor: 4000, data: "2025-02-01", mesReferencia: "2025-02", centroCusto: "GERAL", criadoManualBrisa: true };
const entrada = (dados: Partial<Entrada> = {}): Entrada => ({
  id: randomUUID(), tituloId: titulo.id, saldoEsperado: 10000, valor: avulsa.valor, dataPagamento: avulsa.data, via: "PIX",
  somenteVincular: false, escolha: "", assinatura: "", ...dados,
});
const pagar = (dados: Entrada, usuario = "admin") => pagarTituloWidesys(db, usuario, dados);
const ler = () => lerOperacaoUnificada(db, { somenteWidesysFinanceiro: true });

beforeAll(async () => {
  const modelo = banco(arquivoModelo);
  try {
    await criarSchemaSinteticoDespesas(modelo);
    const financeiro = { nome: "Financeiro QA", senhaHash: "inutilizavel", perfil: "FINANCEIRO", acessoGlobal: true,
      permissoesExtras: JSON.stringify(["cadastros.sensiveis", "despesas.editar", "caixa.editar"]) };
    await modelo.usuario.createMany({ data: [
      { id: "admin", usuario: "admin", perfil: "ADMINISTRADOR", nome: "Admin QA", senhaHash: "inutilizavel" },
      { ...financeiro, id: "fin", usuario: "fin" },
      { ...financeiro, id: "leitor", usuario: "leitor", perfil: "CONTABILIDADE" },
      { ...financeiro, id: "sem-caixa", usuario: "sem-caixa", permissoesNegadas: '["caixa.editar"]' },
      { ...financeiro, id: "restrito", usuario: "restrito", acessoGlobal: false },
      { ...financeiro, id: "inativo", usuario: "inativo", ativo: false },
    ] });
    await modelo.tituloFinanceiroLegado.create({ data: titulo });
  } finally {
    await modelo.$disconnect();
  }
}, 60000);
beforeEach(() => {
  arquivo = join(diretorio, `${randomUUID()}.db`);
  copyFileSync(arquivoModelo, arquivo);
  db = banco(arquivo);
});
afterEach(async () => { await db?.$disconnect(); });
afterAll(() => {
  const alvo = resolve(diretorio);
  if (dirname(alvo) !== resolve(tmpdir()) || !basename(alvo).startsWith(prefixo)) throw new Error("Fora do escopo temporário.");
  rmSync(alvo, { recursive: true, force: true });
});

async function conferir(pago: number, quantidade: number) {
  const { linhas } = await ler();
  expect(linhas.filter(l => l.dominio === "PAGAR")).toMatchObject([
    { chave: tituloChave, valor: 10000, pago, aberto: 10000 - pago, contabiliza: true },
  ]);
  const saidas = linhas.filter(l => l.dominio === "MOVIMENTO" && l.contabiliza);
  expect(saidas).toHaveLength(quantidade);
  expect(saidas.every(l => l.natureza === "SAIDA" && l.tituloChave === tituloChave)).toBe(true);
  expect(saidas.reduce((soma, l) => soma + (l.valor ?? 0), 0)).toBe(pago);
  expect(await db.lancamentoCaixa.count()).toBe(quantidade);
  expect(await db.recebimentoWidesysLocal.count()).toBe(quantidade);
}

describe("pagamento de conta Widesys no Brisa · SQLite temporário", () => {
  it("baixa parcialmente, rejeita saldo antigo e quita sem repetir a saída no reenvio", async () => {
    const parcial = entrada();
    expect(await pagar(parcial, "fin")).toEqual({ concluido: "NOVO" });
    expect(await pagar(parcial, "fin")).toEqual({ concluido: "REPETIDO" });
    expect((await pagar({ ...parcial, valor: 3000 }, "fin")).erro).toBeTruthy();
    expect((await pagar(entrada())).erro).toMatch(/saldo mudou/i);
    expect((await pagar(entrada({ saldoEsperado: 6000, valor: 6001 }))).erro).toMatch(/ultrapassa/i);
    await conferir(4000, 1);
    const quitar = entrada({ saldoEsperado: 6000, valor: 6000, dataPagamento: "2025-02-03", via: "BOLETO" });
    expect(await pagar(quitar)).toEqual({ concluido: "NOVO" });
    expect(await pagar(quitar)).toEqual({ concluido: "REPETIDO" });
    expect((await pagar(entrada({ saldoEsperado: 0 }))).erro).toBeTruthy();
    await conferir(10000, 2);
    expect(await db.tituloFinanceiroLegado.findUnique({ where: { id: titulo.id } })).toMatchObject(titulo);
  });

  it("oferece só saída manual livre, preserva o registro vinculado e não permite reutilizá-lo", async () => {
    await db.lancamentoCaixa.createMany({ data: [
      { ...avulsa, id: "existente", descricao: "Conserto" }, { ...avulsa, id: "entrada", tipo: "ENTRADA" },
      { ...avulsa, id: "antigo", criadoManualBrisa: false }, { ...avulsa, id: "outra-data", data: "2025-02-03" },
      { ...avulsa, id: "restrita", categoria: "Comissão" }, { ...avulsa, id: "excluida" },
    ] });
    await db.recursoGovernado.create({ data: { tipo: "CAIXA", origemId: "excluida", status: "EXCLUIDO", motivo: "QA", autorId: "admin" } });
    const dados = entrada({ somenteVincular: true });
    const previa = (await pagar(dados, "fin")).coincidencias!;
    expect(previa.opcoes.map(s => s.id)).toEqual(["existente"]);
    const vincular = { ...dados, escolha: "existente", assinatura: previa.assinatura };
    await pagar({ ...vincular, escolha: "NOVA" }, "fin");
    await pagar({ ...vincular, escolha: "excluida" }, "fin");
    await pagar({ ...vincular, assinatura: "adulterada" }, "fin");
    expect(await db.recebimentoWidesysLocal.count()).toBe(0);
    expect(await pagar(vincular, "fin")).toEqual({ concluido: "VINCULADO" });
    expect(await pagar(vincular, "fin")).toEqual({ concluido: "REPETIDO" });
    expect((await pagar(entrada({ somenteVincular: true, saldoEsperado: 6000 }))).erro).toBeTruthy();
    expect(await db.recebimentoWidesysLocal.findMany()).toMatchObject([{ tituloId: titulo.id, lancamentoCaixaId: "existente" }]);
    expect(await db.lancamentoCaixa.count()).toBe(6);
    expect(await db.lancamentoCaixa.findUnique({ where: { id: "existente" } })).toMatchObject({ ...avulsa, descricao: "Conserto" });
  });

  it("exige confirmação quando dois pagamentos legítimos têm data e valor iguais", async () => {
    await pagar(entrada());
    const segundo = entrada({ saldoEsperado: 6000 });
    const previa = (await pagar(segundo)).coincidencias!;
    expect(previa).toMatchObject({ opcoes: [], repeticao: true });
    await conferir(4000, 1);
    expect(await pagar({ ...segundo, assinatura: previa.assinatura, escolha: "NOVA" })).toEqual({ concluido: "NOVO" });
    await conferir(8000, 2);
  });

  it("em duas solicitações concorrentes sobre o mesmo saldo, só uma cria saída", async () => {
    const outraConexao = banco(arquivo);
    try {
      const resultados = await Promise.all([pagar(entrada()), pagarTituloWidesys(outraConexao, "fin", entrada())]);
      expect(resultados.filter(r => r.concluido === "NOVO")).toHaveLength(1);
      expect(resultados.filter(r => r.erro)).toHaveLength(1);
    } finally {
      await outraConexao.$disconnect();
    }
    await conferir(4000, 1);
  }, 30000);

  it("não cria outra saída se o movimento escolhido for vinculado a outra conta durante a confirmação", async () => {
    await db.lancamentoCaixa.create({ data: { ...avulsa, id: "pix" } });
    await db.tituloFinanceiroLegado.create({ data: { ...titulo, id: "outra", legadoId: "43", ultimoItemId: "item-outra" } });
    const primeiro = entrada({ tituloId: "outra" });
    const segundo = entrada();
    const previa1 = (await pagar(primeiro)).coincidencias!;
    const previa2 = (await pagar(segundo)).coincidencias!;
    expect(await pagar({ ...primeiro, escolha: "pix", assinatura: previa1.assinatura })).toEqual({ concluido: "VINCULADO" });
    expect((await pagar({ ...segundo, escolha: "pix", assinatura: previa2.assinatura })).erro).toBeTruthy();
    expect(await db.lancamentoCaixa.count()).toBe(1);
    expect(await db.recebimentoWidesysLocal.findMany()).toMatchObject([{ tituloId: "outra", lancamentoCaixaId: "pix" }]);
  });

  it("nega por papel, escopo, permissão negada ou usuário desativado e protege despesas restritas", async () => {
    for (const usuario of ["leitor", "restrito", "sem-caixa", "inativo", "inexistente"]) {
      expect((await pagar(entrada(), usuario)).erro).toBeTruthy();
    }
    await db.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { planoContaRotulo: "Administração/comissão" } });
    expect((await pagar(entrada(), "fin")).erro).toBeTruthy();
    expect(await db.lancamentoCaixa.count()).toBe(0);
    expect(await pagar(entrada())).toEqual({ concluido: "NOVO" });
    expect(await db.recebimentoWidesysLocal.findMany()).toMatchObject([{ restrito: true }]);
    expect((await ler()).linhas.every(linha => linha.restrito)).toBe(true);
  });

  it.each(["2025-01", "2025-02"])("não altera o caixa se o mês %s da conta ou do pagamento estiver fechado", async mesLancamento => {
    await db.fechamentoMensal.create({ data: { mesLancamento, detalhe: "{}", comissaoTotal: 0 } });
    expect((await pagar(entrada())).erro).toMatch(/fechado/i);
    await conferir(0, 0);
  });

  it("bloqueia contas inaplicáveis, excluídas, divergentes e importação em andamento", async () => {
    for (const alteracao of [
      { natureza: "RECEBER", escopo: "TITULO_RECEBER" }, { situacaoNormalizada: "CANCELADO" },
      { statusImportacao: "QUARENTENA" }, { statusImportacao: "AUSENTE_NA_FONTE" }, { situacaoNormalizada: "PAGO", valorAberto: 0 },
    ]) {
      await db.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { ...titulo, statusImportacao: "STAGING", ...alteracao } });
      expect((await pagar(entrada())).erro).toBeTruthy();
    }
    await db.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: titulo });
    await db.importacaoLegadoLote.create({ data: { origem: "WIDESYS", capturaId: "lote", manifestoHash: "qa", capturadoEm: captura.capturadoEm } });
    expect((await pagar(entrada())).erro).toMatch(/importação/i);
    await db.importacaoLegadoLote.updateMany({ data: { status: "CONCLUIDO" } });
    await db.movimentoFinanceiroLegado.create({ data: { ...captura, legadoId: "saida", ultimoItemId: "item-saida", natureza: "SAIDA",
      tituloEscopo: titulo.escopo, tituloLegadoId: titulo.legadoId, valor: -4000, dataMovimento: avulsa.data } });
    expect((await pagar(entrada())).erro).toMatch(/divergência/i);
    await db.recursoGovernado.create({ data: { tipo: "TITULO", origemId: tituloChave, status: "EXCLUIDO", motivo: "QA", autorId: "admin" } });
    expect((await pagar(entrada())).erro).toMatch(/indisponível/i);
    expect(await db.lancamentoCaixa.count()).toBe(0);
    expect(await db.recebimentoWidesysLocal.count()).toBe(0);
  });

  it("mantém a saída única quando o Widesys espelha a baixa e permite quitar apenas o restante", async () => {
    const parcial = entrada({ via: "CARTAO_DEBITO" });
    expect(await pagar(parcial)).toEqual({ concluido: "NOVO" });
    const baixa = await db.recebimentoWidesysLocal.findUniqueOrThrow({ where: { id: parcial.id } });
    const dados = { ...captura, tituloEscopo: titulo.escopo, tituloLegadoId: titulo.legadoId, importadoEm: new Date(baixa.criadoEm.getTime() + 1000) };
    await db.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { valorPago: 4000, valorAberto: 6000, situacaoNormalizada: "PARCIAL" } });
    await db.baixaFinanceiraLegado.create({ data: { ...dados, legadoId: "baixa", ultimoItemId: "item-baixa", movimentoLegadoId: "movimento",
      escopo: "BAIXA_PAGAR", natureza: "PAGAMENTO", valor: 4000, forma: "Cartão de débito", dataPagamento: avulsa.data } });
    await db.movimentoFinanceiroLegado.create({ data: { ...dados, legadoId: "movimento", ultimoItemId: "item-movimento",
      natureza: "SAIDA", valor: -4000, dataMovimento: avulsa.data } });
    await conferir(4000, 1);
    expect(await pagar(parcial)).toEqual({ concluido: "REPETIDO" });
    expect(await pagar(entrada({ saldoEsperado: 6000, valor: 6000 }))).toEqual({ concluido: "NOVO" });
    await conferir(10000, 2);
  });
});
