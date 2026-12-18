import { PrismaClient } from "@prisma/client";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";
import { consultarComissoes } from "./consulta";
import { salvarHistorico, lerHistorico, fixarAutomaticas } from "./historico";
import type { EscolhaHistorico } from "./historico-tipos";

vi.mock("server-only", () => ({}));

const pasta = mkdtempSync(join(tmpdir(), "hc-"));
const db = new PrismaClient({ datasources: { db: { url: "file:" + join(pasta, "teste.db").replaceAll("\\", "/") } } });
const data = new Date("2026-12-15T12:00:00Z");
const apurar = () => consultarComissoes(db, "2025-01-01", "2026-12-31");
const item = async (id: string) => (await lerHistorico(db)).itens.find(i => i.id === id)!;
const gravar = (lote: EscolhaHistorico[], usuario = "ADMINISTRADOR") => db.$transaction(tx => salvarHistorico(tx, usuario, lote));

async function titulo(id: string, plano: string, mes: string, recebido = 12300) {
  const ultimoItem = await db.importacaoLegadoItem.create({ data: {
    loteId: "lote", origem: "WIDESYS", escopo: "TITULO_RECEBER", legadoId: id, snapshotHash: id, acao: "CRIAR",
  } });
  const snapshot = JSON.stringify({ campos: { ["valor_aluguel_" + plano]: ["100,00"], iptu_administrado: ["10,00"],
    condominio_administrado: ["8,00"], tarifa_bancaria: ["2,00"], multa: ["2,00"], juros: ["1,00"] } });
  return db.tituloFinanceiroLegado.create({ data: {
    id, escopo: "TITULO_RECEBER", natureza: "RECEBER", legadoId: id, ultimoItemId: ultimoItem.id, capturadoEm: data,
    vencimento: mes + "-10", valorDevido: 12300, valorPago: recebido, valorAberto: 12300 - recebido,
    multa: 200, juros: 100, situacaoNormalizada: recebido === 12300 ? "PAGO" : "PARCIAL",
    planoContaRotulo: "Aluguel " + plano, snapshot, snapshotHash: id,
  } });
}

beforeAll(async () => {
  await criarSchemaSinteticoDespesas(db);
  await db.importacaoLegadoLote.create({ data: {
    id: "lote", origem: "WIDESYS", capturaId: "teste", manifestoHash: "teste", capturadoEm: data, status: "CONCLUIDO",
  } });
  for (const perfil of ["ADMINISTRADOR", "FINANCEIRO"]) {
    await db.usuario.create({ data: { id: perfil, nome: perfil, usuario: perfil, perfil, senhaHash: "teste" } });
  }
  await db.empreendimento.create({ data: { id: "a", nome: "Azul" } });
  await db.regraComissao.create({ data: { empreendimentoId: "a", vigencia: "2026-01", taxaBps: 825, usuarioId: "ADMINISTRADOR" } });
  await titulo("1", "azul", "2025-10");
  await titulo("2", "azul", "2026-03");
  await titulo("3", "azul", "2026-03", 5000);
  await titulo("4", "duvida", "2026-04");
  await titulo("5", "duvida", "2026-04");
  await titulo("6", "azul", "2026-04", 0);
});

afterAll(async () => {
  await db.$disconnect();
  for (const ext of ["", "-journal", "-wal", "-shm"]) rmSync(join(pasta, "teste.db" + ext), { force: true });
  rmdirSync(pasta);
});

describe("apuração histórica do Widesys", () => {
  it("usa só o aluguel recebido e a taxa do Brisa por competência, sem duplicar nem movimentar caixa", async () => {
    const antes = await apurar();
    expect(antes.linhas).toEqual([
      { mes: "2025-10", empreendimento: "Azul", recebido: 12300, base: 10000, comissao: 1000, quantidade: 1 },
      { mes: "2026-03", empreendimento: "Azul", recebido: 12300, base: 10000, comissao: 825, quantidade: 1 },
    ]);
    expect(antes.semBase).toBe(3);
    expect(antes.historico?.itens).toHaveLength(5);
    expect(await db.$transaction(fixarAutomaticas)).toBe(2);
    expect(await db.$transaction(fixarAutomaticas)).toBe(0);
    await db.regraComissao.updateMany({ data: { taxaBps: 500 } });
    await db.tituloFinanceiroLegado.updateMany({ data: { capturadoEm: new Date(), snapshotHash: "outra captura" } });
    expect((await apurar()).linhas).toEqual(antes.linhas);
    expect(await db.lancamentoCaixa.count()).toBe(0);
    expect(await db.recebimento.count()).toBe(0);
  });

  it("reserva o parcial para revisão, valida o teto, rejeita perfis e versões indevidos e permite desfazer", async () => {
    const parcial = await item("3");
    expect(parcial).toMatchObject({ base: null, comissao: null, estado: "PENDENTE" });
    const escolha: EscolhaHistorico = { id: "3", versao: parcial.versao, acao: "CONFIRMAR", empreendimentoId: "a", base: 4000 };
    expect((await gravar([escolha], "FINANCEIRO")).erro).toBeTruthy();
    expect((await gravar([{ ...escolha, base: 5001 }])).erro).toBeTruthy();
    expect(await gravar([escolha])).toEqual({ quantidade: 1 });
    expect((await gravar([escolha])).erro).toBeTruthy();
    const depois = await item("3");
    expect(depois).toMatchObject({ base: 4000, estado: "REVISADO", comissao: 200 });
    expect((await apurar()).linhas.find(l => l.mes === "2026-03")).toMatchObject({ quantidade: 2, base: 14000, comissao: 1025 });
    expect(await gravar([{ id: "3", versao: depois.versao, acao: "DESFAZER" }])).toEqual({ quantidade: 1 });
    expect((await item("3")).estado).toBe("PENDENTE");
    expect(await db.eventoComissaoHistorica.count({ where: { tituloId: "3" } })).toBe(2);
  });

  it("preserva as bases no lote, bloqueia repetição e volta para conferência se a origem mudar", async () => {
    const lote = (await lerHistorico(db)).itens.filter(i => i.plano === "Aluguel duvida").map(i => ({
      id: i.id, versao: i.versao, acao: "CONFIRMAR" as const, empreendimentoId: "a",
    }));
    expect((await gravar([lote[0], lote[0]])).erro).toBeTruthy();
    expect((await gravar([lote[0], { ...lote[1], base: 8000 }])).erro).toBeTruthy();
    expect((await item("4")).estado).toBe("PENDENTE");
    expect(await gravar(lote)).toEqual({ quantidade: 2 });
    expect((await apurar()).linhas.find(l => l.mes === "2026-04")).toMatchObject({ quantidade: 2, base: 20000, comissao: 1000 });
    await db.tituloFinanceiroLegado.update({ where: { id: "4" }, data: { valorPago: 1000, valorAberto: 11300 } });
    const mudou = await item("4");
    expect(mudou).toMatchObject({ estado: "PENDENTE", comissao: null, manual: false });
    expect(await gravar([{ id: "4", versao: mudou.versao, acao: "EXCLUIR" }])).toEqual({ quantidade: 1 });
    expect((await item("4")).estado).toBe("FORA");
    expect(await db.tituloFinanceiroLegado.count()).toBe(6);
    expect(await db.lancamentoCaixa.count()).toBe(0);
  });

  it("protege competências fechadas", async () => {
    await db.fechamentoMensal.create({ data: { mesLancamento: "2026-03", comissaoTotal: 0, detalhe: "{}" } });
    const p = await item("3");
    expect(p.fechado).toBe(true);
    expect((await gravar([{ id: "3", versao: p.versao, acao: "EXCLUIR" }])).erro).toBeTruthy();
  });
});
