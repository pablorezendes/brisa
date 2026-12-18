import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";

const mocks = vi.hoisted(() => ({ banco: null as PrismaClient | null, evento: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ get prisma() { return mocks.banco; } }));
vi.mock("@/lib/fiscal/eventos-aluguel", () => ({ registrarEventoDeAluguel: mocks.evento }));
vi.mock("@/lib/integracoes/sicoob", async () => ({
  ...await import("@/lib/integracoes/sicoob/eventos"),
  obterEstadoConfiguracaoSicoob: () => ({ ambiente: "producao" }),
}));

import { registrarNotificacaoWebhookSicoob, reprocessarConciliacaoSicoob } from "./boletos-sicoob";

let db: PrismaClient;
let pasta: string;
let contaBancariaId: string;
beforeAll(async () => {
  pasta = mkdtempSync(join(tmpdir(), "brisa-evento-boleto-"));
  db = new PrismaClient({ datasources: { db: { url: "file:" + join(pasta, "teste.db").replaceAll("\\", "/") } } });
  mocks.banco = db;
  await criarSchemaSinteticoDespesas(db);
  const conta = await db.contaBancaria.create({ data: {
    codigoBanco: "756", nomeBanco: "Teste", agencia: "0001", numero: "0001", apelido: "Teste",
    ambiente: "PRODUCAO", integracaoHabilitada: true,
  } });
  contaBancariaId = conta.id;
});
beforeEach(() => { mocks.evento.mockReset(); });
afterAll(async () => {
  await db?.$disconnect();
  if (pasta) {
    for (const nome of ["teste.db", "teste.db-journal", "teste.db-wal", "teste.db-shm"]) rmSync(join(pasta, nome), { force: true });
    rmdirSync(pasta);
  }
});

let sequencia = 0;
async function criarBoleto(ambienteBanco = "PRODUCAO", aluguelFiscal = true) {
  const titulo = await db.recebimento.create({ data: {
    contratoId: "contrato", empreendimentoId: "empreendimento", competencia: "2026-12", mesLancamento: "2026-12",
    criadoManualBrisa: true, aluguelFiscal, valor: 9000, iptu: 1000,
  } });
  return db.boleto.create({ data: {
    contaBancariaId, recebimentoId: titulo.id, chaveIdempotencia: randomUUID(), ambienteBanco,
    seuNumero: randomUUID(), nossoNumero: String(++sequencia), numeroClienteBanco: 1, numeroContaBanco: 1,
    codigoModalidadeBanco: 1, especieDocumentoBanco: "RC", pagadorNome: "Teste", pagadorCpfCnpj: "123",
    valor: 10000, dataVencimento: "2026-12-10", status: "REGISTRADO",
  } });
}

async function liquidacao(boleto: { id: string; recebimentoId: string }, valor = 10000) {
  const evento = await db.eventoBoleto.create({ data: {
    boletoId: boleto.id, chaveEvento: randomUUID(), payloadHash: "teste", origem: "MOVIMENTACAO", tipo: "LIQUIDACAO_CONFIRMADA", situacaoBanco: "LIQUI",
  } });
  return db.pagamentoRecebimento.create({ data: {
    contaBancariaId, boletoId: boleto.id, recebimentoId: boleto.recebimentoId, eventoBoletoId: evento.id, valor,
    dataPagamento: "2026-12-09", conciliadoEm: null, chaveIdempotencia: "pagamento:" + evento.chaveEvento,
  } });
}

describe("evento fiscal na conciliação Sicoob", () => {
  it("sinaliza pela cobrança na primeira conciliação integral, inclusive quando a baixa foi reprocessada", async () => {
    const boleto = await criarBoleto();
    const pagamento = await liquidacao(boleto);
    await reprocessarConciliacaoSicoob(pagamento.id, "teste");
    await reprocessarConciliacaoSicoob(pagamento.id, "teste");
    expect(mocks.evento).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      origem: "RECEBIMENTO", origemId: boleto.recebimentoId, canal: "SICOOB", evento: "QUITACAO", data: "2026-12-09",
    });
    expect(await db.pagamentoRecebimento.count({ where: { recebimentoId: boleto.recebimentoId } })).toBe(1);
    expect(await db.recebimento.findUnique({ where: { id: boleto.recebimentoId } })).toMatchObject({ recebido: 10000 });
  });

  it("deixa o webhook tipo 7 como aviso, sem baixa nem evento fiscal", async () => {
    const boleto = await criarBoleto();
    const resultado = await registrarNotificacaoWebhookSicoob({ tipoMovimento: 7, nossoNumero: boleto.nossoNumero });
    expect(resultado.boletoId).toBe(boleto.id);
    expect(await db.boleto.findUnique({ where: { id: boleto.id } })).toMatchObject({ status: "PAGAMENTO_REPORTADO" });
    expect(await db.recebimento.findUnique({ where: { id: boleto.recebimentoId } })).toMatchObject({ recebido: null });
    expect(mocks.evento).not.toHaveBeenCalled();
  });

  it.each([
    ["pagamento parcial", 9000, "PRODUCAO", true, "DIVERGENTE"],
    ["pagamento maior", 10001, "PRODUCAO", true, "DIVERGENTE"],
    ["simulação do banco", 10000, "SANDBOX", true, "CONCILIADO"],
    ["conta sem aluguel", 10000, "PRODUCAO", false, "CONCILIADO"],
  ] as const)("não cria evento por %s", async (_, valor, ambiente, aluguel, conciliacaoStatus) => {
    const boleto = await criarBoleto(ambiente, aluguel);
    const pagamento = await liquidacao(boleto, valor);
    await reprocessarConciliacaoSicoob(pagamento.id, "teste");
    expect(await db.boleto.findUnique({ where: { id: boleto.id } })).toMatchObject({ conciliacaoStatus });
    expect(mocks.evento).not.toHaveBeenCalled();
  });
});
