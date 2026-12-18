import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hojeISO } from "@/lib/dominio/periodo";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";

const runtime = vi.hoisted(() => ({ banco: null as PrismaClient | null }));
const eventoFiscal = vi.hoisted(() => vi.fn());
vi.mock("@/lib/fiscal/eventos-aluguel", () => ({ registrarEventoDeAluguel: eventoFiscal }));
vi.mock("@/lib/db", () => ({ get prisma() { return runtime.banco; } }));
vi.mock("@/lib/acesso/servidor", () => ({
  acessoAtual: async () => ({ perfil: "ADMINISTRADOR", usuarioId: "teste", ativo: true, global: true, permissoes: ["unificacao.ver", "cadastros.sensiveis"], regras: [] }),
  exigirPermissaoAcesso: async () => ({ perfil: "ADMINISTRADOR", usuarioId: "teste" }),
}));
vi.mock("@/lib/autorizacao", () => ({ exigirPermissaoFinanceira: async () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("REDIRECT"); } }));

import { registrarBaixaRecebimentoManual, registrarBaixaRecebimentoWidesys, salvarRecebimentoManual } from "./actions";
import { consultarComissoes } from "@/lib/comissoes/consulta";

let banco: PrismaClient;
let pasta: string;
let contratoId: string;

function formulario(campos: Record<string, string>) {
  const dados = new FormData();
  for (const [campo, valor] of Object.entries(campos)) dados.set(campo, valor);
  return dados;
}

beforeEach(() => { eventoFiscal.mockReset(); });

beforeAll(async () => {
  pasta = mkdtempSync(join(tmpdir(), "brisa-recebimento-manual-"));
  banco = new PrismaClient({ datasources: { db: { url: `file:${join(pasta, "teste.db").replaceAll("\\", "/")}` } } });
  runtime.banco = banco;
  await criarSchemaSinteticoDespesas(banco);
  const empreendimento = await banco.empreendimento.create({ data: { nome: "Teste" } });
  const unidade = await banco.unidade.create({ data: { empreendimentoId: empreendimento.id, identificacao: "101" } });
  const contrato = await banco.contrato.create({ data: { unidadeId: unidade.id } });
  contratoId = contrato.id;
});

afterAll(async () => {
  await banco?.$disconnect();
  if (pasta) {
    for (const arquivo of ["teste.db", "teste.db-journal", "teste.db-wal", "teste.db-shm"]) rmSync(join(pasta, arquivo), { force: true });
    rmdirSync(pasta);
  }
});

describe("lançamentos manuais de recebimento", () => {
  it("evita quitação acidental ao escolher parcial sem valor ou manter data na conta em aberto", async () => {
    const form = formulario({ contratoId, descricao: "Cobrança", valor: "100,00", vencimento: "2026-12-10", modoPagamento: "PARCIAL", dataPagamento: "2026-12-10", via: "PIX" });
    const id = randomUUID();
    await expect(salvarRecebimentoManual(id, {}, form)).resolves.toHaveProperty("erro");
    form.set("recebido", "100,00");
    await expect(salvarRecebimentoManual(id, {}, form)).resolves.toHaveProperty("erro");
    form.delete("recebido");
    form.set("modoPagamento", "ABERTO");
    await expect(salvarRecebimentoManual(id, {}, form)).resolves.toHaveProperty("erro");
    expect(await banco.recebimento.findUnique({ where: { id } })).toBeNull();
    expect(await banco.lancamentoCaixa.findUnique({ where: { id } })).toBeNull();
  });

  it("cria a entrada vinculada ao dar baixa na criação e reaplicar preserva uma única entrada", async () => {
    const id = randomUUID();
    const form = formulario({ contratoId, descricao: "Aluguel avulso", vencimento: "2026-11-05", valor: "100,00", dataPagamento: "2026-11-06", via: "PIX" });
    await expect(salvarRecebimentoManual(id, {}, form)).rejects.toThrow("REDIRECT");
    await expect(salvarRecebimentoManual(id, {}, form)).resolves.toHaveProperty("erro");
    const titulo = await banco.recebimento.findUniqueOrThrow({ where: { id }, include: { entradasManuais: true } });
    expect(titulo).toMatchObject({ criadoManualBrisa: true, vencimentoManual: "2026-11-05", recebido: 10000 });
    expect(titulo.entradasManuais).toMatchObject([{ recebimentoManualId: id, tipo: "ENTRADA", criadoManualBrisa: true, data: "2026-11-06", valor: 10000 }]);
    // O texto livre "Aluguel" não habilita automação fiscal.
    expect(titulo.aluguelFiscal).toBe(false);
    expect(eventoFiscal).not.toHaveBeenCalled();
  });

  it("fatura aluguel explícito e sinaliza a quitação somente ao zerar o total com os repasses", async () => {
    const id = randomUUID();
    const dados = formulario({ contratoId, descricao: "Aluguel", vencimento: "2027-03-10", valor: "150,00", aluguel: "sim", iptu: "50" });
    await expect(salvarRecebimentoManual(id, {}, dados)).rejects.toThrow("REDIRECT");
    expect(eventoFiscal).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      origem: "RECEBIMENTO", origemId: id, canal: "BRISA", evento: "FATURAMENTO", data: hojeISO(),
    });
    const baixar = (valor: string) => registrarBaixaRecebimentoManual(id, randomUUID(), "/recebimentos", {},
      formulario({ valor, via: "PIX", dataPagamento: "2027-03-09" }));
    await expect(baixar("100,00")).rejects.toThrow("REDIRECT");
    expect(eventoFiscal).toHaveBeenCalledTimes(1);
    await expect(baixar("50,00")).rejects.toThrow("REDIRECT");
    expect(eventoFiscal).toHaveBeenLastCalledWith(expect.anything(), {
      origem: "RECEBIMENTO", origemId: id, canal: "BRISA", evento: "QUITACAO", data: "2027-03-09",
    });
    await expect(baixar("50,00")).resolves.toHaveProperty("erro");
    expect(eventoFiscal).toHaveBeenCalledTimes(2);
  });

  it("preserva a atomicidade se o registro local do evento falhar antes do commit", async () => {
    const id = randomUUID();
    eventoFiscal.mockRejectedValueOnce(new Error("Falha local simulada"));
    const dados = formulario({ contratoId, descricao: "Aluguel", vencimento: "2027-04-10", valor: "300", aluguel: "sim",
      dataPagamento: "2027-04-10", via: "PIX", modoPagamento: "TOTAL" });
    await expect(salvarRecebimentoManual(id, {}, dados)).rejects.toThrow("Falha local simulada");
    expect(await banco.recebimento.findUnique({ where: { id } })).toBeNull();
    expect(await banco.lancamentoCaixa.findUnique({ where: { id } })).toBeNull();
  });

  it("uma baixa parcial repetida preserva o saldo e as datas das entradas", async () => {
    const id = randomUUID();
    const baixaId = randomUUID();
    const criacao = formulario({ contratoId, descricao: "Cobrança avulsa", vencimento: "2026-11-10", valor: "150,00" });
    const baixa = formulario({ valor: "30,00", dataPagamento: "2026-11-11", via: "PIX" });
    await expect(salvarRecebimentoManual(id, {}, criacao)).rejects.toThrow("REDIRECT");
    await expect(registrarBaixaRecebimentoManual(id, baixaId, "/recebimentos", {}, baixa)).rejects.toThrow("REDIRECT");
    await expect(registrarBaixaRecebimentoManual(id, baixaId, "/recebimentos", {}, baixa)).resolves.toHaveProperty("erro");
    const titulo = await banco.recebimento.findUniqueOrThrow({ where: { id }, include: { entradasManuais: true } });
    expect(titulo.recebido).toBe(3000);
    expect(titulo.entradasManuais).toMatchObject([{ data: "2026-11-11", valor: 3000 }]);
  });
});

async function tituloWidesys() {
  const legadoId = randomUUID();
  const capturadoEm = new Date("2026-11-10T12:00:00Z");
  const lote = await banco.importacaoLegadoLote.create({ data: {
    origem: "WIDESYS", capturaId: legadoId, manifestoHash: legadoId, capturadoEm, status: "CONCLUIDO",
  } });
  const item = await banco.importacaoLegadoItem.create({ data: {
    loteId: lote.id, origem: "WIDESYS", escopo: "TITULO_RECEBER", legadoId, snapshotHash: legadoId, acao: "CRIAR",
  } });
  return banco.tituloFinanceiroLegado.create({ data: {
    escopo: "TITULO_RECEBER", natureza: "RECEBER", legadoId, ultimoItemId: item.id, capturadoEm,
    competencia: "2026-11", vencimento: "2026-11-10", valorDevido: 15000, valorPago: 2000, valorAberto: 13000,
    situacaoNormalizada: "PARCIAL", snapshot: "{}", snapshotHash: legadoId,
  } });
}

describe("baixa no Brisa de título do Widesys", () => {
  const baixa = (valor: string) => formulario({ valor, dataPagamento: "2026-11-11", via: "PIX" });

  it("quita um repasse isolado sem disparar a automação de aluguel", async () => {
    const titulo = await tituloWidesys();
    await banco.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { planoContaRotulo: "IPTU" } });
    await expect(registrarBaixaRecebimentoWidesys(titulo.id, randomUUID(), "/recebimentos", {}, baixa("130,00"))).rejects.toThrow("REDIRECT");
    expect(eventoFiscal).not.toHaveBeenCalled();
  });

  it("aceita parcial e quitação, preservando a base original e um movimento por recebimento", async () => {
    const titulo = await tituloWidesys();
    await banco.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { planoContaRotulo: "Aluguel Teste" } });
    const id = randomUUID();
    const registrar = (valor: string, requisicao = randomUUID()) => registrarBaixaRecebimentoWidesys(titulo.id, requisicao, "/recebimentos", {}, baixa(valor));
    await expect(registrar("30,00", id)).rejects.toThrow("REDIRECT");
    await expect(registrar("30,00", id)).rejects.toThrow("REDIRECT");
    await expect(registrar("40,00", id)).resolves.toHaveProperty("erro");

    // A mesma baixa chegou posteriormente na fotografia do Widesys.
    await banco.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { valorPago: 5000, valorAberto: 10000 } });
    await expect(registrar("100,01")).resolves.toHaveProperty("erro", "O valor informado ultrapassa o saldo em aberto.");
    expect(eventoFiscal).not.toHaveBeenCalled();
    const quitacao = randomUUID();
    await expect(registrar("100,00", quitacao)).rejects.toThrow("REDIRECT");
    await expect(registrar("100,00", quitacao)).rejects.toThrow("REDIRECT");
    await expect(registrar("0,01")).resolves.toHaveProperty("erro");
    expect(eventoFiscal).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      origem: "TITULO_WIDESYS", origemId: titulo.id, canal: "BRISA", evento: "QUITACAO", data: "2026-11-11",
    });

    const pagamentos = await banco.recebimentoWidesysLocal.findMany({ where: { tituloId: titulo.id }, orderBy: { valor: "asc" }, include: { lancamentoCaixa: true } });
    expect(pagamentos.map(pagamento => pagamento.valor)).toEqual([3000, 10000]);
    for (const pagamento of pagamentos) {
      expect(pagamento).toMatchObject({ valorDevidoOrigemNaBaixa: 15000, valorPagoOrigemNaBaixa: 2000, valorAbertoOrigemNaBaixa: 13000, usuarioId: "teste" });
      expect(pagamento.lancamentoCaixa).toMatchObject({ id: pagamento.id, valor: pagamento.valor, data: "2026-11-11", tipo: "ENTRADA" });
    }
    expect(await banco.tituloFinanceiroLegado.findUnique({ where: { id: titulo.id } })).toMatchObject({ valorPago: 5000, valorAberto: 10000 });
  });

  it("não inicia o controle do título enquanto uma importação estiver processando", async () => {
    const titulo = await tituloWidesys();
    const lote = await banco.importacaoLegadoLote.create({ data: {
      origem: "WIDESYS", capturaId: randomUUID(), manifestoHash: "teste", capturadoEm: new Date(),
    } });
    const id = randomUUID();
    try {
      await expect(registrarBaixaRecebimentoWidesys(titulo.id, id, "/recebimentos", {}, baixa("30,00"))).resolves.toHaveProperty("erro");
      expect(await banco.lancamentoCaixa.findUnique({ where: { id } })).toBeNull();
    } finally {
      await banco.importacaoLegadoLote.delete({ where: { id: lote.id } });
    }
  });
});

async function contratoWidesys() {
  const legadoId = randomUUID();
  const capturadoEm = new Date("2026-11-10T12:00:00Z");
  const lote = await banco.importacaoLegadoLote.create({ data: {
    origem: "WIDESYS", capturaId: legadoId, manifestoHash: legadoId, capturadoEm, status: "CONCLUIDO",
  } });
  const item = await banco.importacaoLegadoItem.create({ data: {
    loteId: lote.id, origem: "WIDESYS", escopo: "CONTRATO", legadoId, snapshotHash: legadoId, acao: "CRIAR",
  } });
  return banco.contratoLegado.create({ data: {
    legadoId, ultimoItemId: item.id, capturadoEm, situacaoOrigem: "- Vigente", numeroContrato: legadoId,
    snapshot: "{}", snapshotHash: legadoId,
  } });
}

describe("nova cobrança vinculada ao contrato importado", () => {
  it("aplica a taxa da criação e apura uma vez por título, mesmo com várias baixas e troca de taxa", async () => {
    const contrato = await contratoWidesys();
    const empreendimento = await banco.empreendimento.create({ data: { nome: "Aluguel teste" } });
    const regra = await banco.regraComissao.create({ data: {
      empreendimentoId: empreendimento.id, vigencia: "2027-01", taxaBps: 850, usuarioId: "teste",
    } });
    const id = randomUUID();
    const dados = formulario({ contratoId: "WIDESYS:" + contrato.id, descricao: "Aluguel", vencimento: "2027-02-10", valor: "1200,00",
      aluguel: "sim", iptu: "50", cond: "150", modoPagamento: "PARCIAL", recebido: "100,00", dataPagamento: "2027-02-05", via: "PIX" });
    await expect(salvarRecebimentoManual(id, {}, dados)).resolves.toHaveProperty("erro");
    dados.set("empreendimentoId", empreendimento.id);
    dados.set("cond", "1150");
    await expect(salvarRecebimentoManual(id, {}, dados)).resolves.toHaveProperty("erro");
    dados.set("cond", "150");
    const caixaAntes = await banco.lancamentoCaixa.count();
    await expect(salvarRecebimentoManual(id, {}, dados)).rejects.toThrow("REDIRECT");
    await expect(salvarRecebimentoManual(id, {}, dados)).resolves.toHaveProperty("erro");
    const apurar = () => consultarComissoes(banco, "2027-02-01", "2027-02-28");
    expect(await apurar()).toMatchObject({ linhas: [], semBase: 1 });
    await banco.regraComissao.updateMany({ where: { empreendimentoId: regra.empreendimentoId }, data: { taxaBps: 0 } });
    const baixa = (valor: string) => registrarBaixaRecebimentoManual(id, randomUUID(), "/recebimentos", {},
      formulario({ valor, dataPagamento: "2027-02-10", via: "PIX" }));
    await expect(baixa("500,00")).rejects.toThrow("REDIRECT");
    expect(eventoFiscal).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      origem: "CONTA_LEGADO", origemId: id, canal: "BRISA", evento: "FATURAMENTO", data: hojeISO(),
    });
    expect((await apurar()).linhas).toMatchObject([{ empreendimento: empreendimento.nome, base: 40000, comissao: 3400, quantidade: 1 }]);
    await expect(baixa("600,00")).rejects.toThrow("REDIRECT");
    expect(eventoFiscal).toHaveBeenCalledTimes(2);
    expect(eventoFiscal).toHaveBeenLastCalledWith(expect.anything(), {
      origem: "CONTA_LEGADO", origemId: id, canal: "BRISA", evento: "QUITACAO", data: "2027-02-10",
    });
    expect(await apurar()).toMatchObject({ linhas: [{ recebido: 120000, base: 100000, comissao: 8500, quantidade: 1 }], semBase: 0 });
    expect(await banco.lancamentoCaixa.count()).toBe(caixaAntes + 3);
    expect(await banco.aluguelContratoLegado.count({ where: { contaId: id } })).toBe(1);
    await banco.recursoGovernado.create({ data: { tipo: "TITULO", origemId: "BRISA:RECEBER:" + id, status: "EXCLUIDO", motivo: "Teste", autorId: "teste" } });
    expect(await apurar()).toEqual({ linhas: [], semBase: 0 });
  });

  it("usa a taxa própria no aluguel nativo, ignora planilhas e não estima a base do título importado", async () => {
    const { unidade } = await banco.contrato.findUniqueOrThrow({ where: { id: contratoId }, include: { unidade: true } });
    await banco.regraComissao.create({ data: {
      empreendimentoId: unidade.empreendimentoId, vigencia: "2027-05", taxaBps: 600, usuarioId: "teste",
    } });
    const id = randomUUID();
    await expect(salvarRecebimentoManual(id, {}, formulario({ contratoId, valor: "700", modoPagamento: "TOTAL", via: "PIX",
      dataPagamento: "2027-05-10", vencimento: "2027-05-10", descricao: "Aluguel", aluguel: "sim", cond: "50" }))).rejects.toThrow("REDIRECT");
    expect(await banco.recebimento.findUniqueOrThrow({ where: { id } })).toMatchObject({
      valor: 65000, cond: 5000, recebido: 70000, taxaComissaoBps: 600, aluguelFiscal: true,
    });
    expect(eventoFiscal.mock.calls.map(([, evento]) => evento)).toEqual([
      { origem: "RECEBIMENTO", origemId: id, canal: "BRISA", evento: "FATURAMENTO", data: hojeISO() },
      { origem: "RECEBIMENTO", origemId: id, canal: "BRISA", evento: "QUITACAO", data: "2027-05-10" },
    ]);
    await banco.recebimento.create({ data: {
      contratoId, empreendimentoId: unidade.empreendimentoId, mesLancamento: "2027-05", competencia: "2027-05",
      valor: 15000, recebido: 15000, taxaComissaoBps: 500, criadoManualBrisa: false,
    } });
    const titulo = await tituloWidesys();
    await banco.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { competencia: "2027-05", vencimento: "2027-05-10" } });
    expect(await consultarComissoes(banco, "2027-05-01", "2027-05-31")).toMatchObject({
      linhas: [{ recebido: 70000, base: 65000, comissao: 3900, quantidade: 1 }], semBase: 1,
    });
  });

  it("cria só a conta no Brisa e recusa reenvio ou mesma cobrança com outro ID", async () => {
    const contrato = await contratoWidesys();
    const id = randomUUID();
    const contratosAntes = await banco.contrato.count();
    const contratosImportadosAntes = await banco.contratoLegado.count();
    const contasNativasAntes = await banco.recebimento.count();
    const caixaAntes = await banco.lancamentoCaixa.count();
    const dados = { contratoId: `WIDESYS:${contrato.id}`, descricao: "Cobrança avulsa", vencimento: "2026-12-10", valor: "150,00" };
    await expect(salvarRecebimentoManual(id, {}, formulario(dados))).rejects.toThrow("REDIRECT");
    await expect(salvarRecebimentoManual(id, {}, formulario(dados))).resolves.toHaveProperty("erro");
    await expect(salvarRecebimentoManual(randomUUID(), {}, formulario({ ...dados, descricao: "  COBRANÇA   AVULSA  " }))).resolves.toHaveProperty("erro");
    expect(await banco.contaReceberContratoLegado.findUnique({ where: { id } })).toMatchObject({
      contratoLegadoId: contrato.id, valor: 15000, recebido: 0, competencia: "2026-12", vencimento: "2026-12-10",
    });
    expect(await banco.contrato.count()).toBe(contratosAntes);
    expect(await banco.contratoLegado.count()).toBe(contratosImportadosAntes);
    expect(await banco.recebimento.count()).toBe(contasNativasAntes);
    expect(await banco.lancamentoCaixa.count()).toBe(caixaAntes);
    expect(await banco.contaReceberContratoLegado.count({ where: { contratoLegadoId: contrato.id } })).toBe(1);
    await expect(salvarRecebimentoManual(randomUUID(), {}, formulario({ ...dados, valor: "200,00" }))).rejects.toThrow("REDIRECT");
    expect(await banco.contaReceberContratoLegado.count({ where: { contratoLegadoId: contrato.id } })).toBe(2);
  });

  it("registra recebimento na criação, parcial e quitação com uma entrada por baixa", async () => {
    const contrato = await contratoWidesys();
    const id = randomUUID();
    const dados = formulario({ contratoId: `WIDESYS:${contrato.id}`, descricao: "Cobrança de manutenção", vencimento: "2026-12-10", valor: "100,00", modoPagamento: "PARCIAL", recebido: "20,00", dataPagamento: "2026-11-18", via: "PIX" });
    await expect(salvarRecebimentoManual(id, {}, dados)).rejects.toThrow("REDIRECT");
    const parcialId = randomUUID();
    const parcial = formulario({ valor: "30,00", dataPagamento: "2026-11-19", via: "TRANSFERENCIA" });
    await expect(registrarBaixaRecebimentoManual(id, parcialId, "/recebimentos", {}, parcial)).rejects.toThrow("REDIRECT");
    await expect(registrarBaixaRecebimentoManual(id, parcialId, "/recebimentos", {}, parcial)).resolves.toHaveProperty("erro");
    await expect(registrarBaixaRecebimentoManual(id, randomUUID(), "/recebimentos", {}, formulario({ valor: "50,01", dataPagamento: "2026-11-19", via: "PIX" }))).resolves.toHaveProperty("erro");
    await expect(registrarBaixaRecebimentoManual(id, randomUUID(), "/recebimentos", {}, formulario({ valor: "50,00", dataPagamento: "2026-11-19", via: "PIX" }))).rejects.toThrow("REDIRECT");
    const conta = await banco.contaReceberContratoLegado.findUniqueOrThrow({ where: { id }, include: { baixas: { include: { lancamentoCaixa: true } } } });
    expect(conta.recebido).toBe(10000);
    expect(conta.baixas).toHaveLength(3);
    expect(conta.baixas.reduce((total, baixa) => total + baixa.lancamentoCaixa.valor, 0)).toBe(10000);
    expect(conta.baixas.every(baixa => baixa.contaId === id && baixa.lancamentoCaixa.tipo === "ENTRADA")).toBe(true);
    expect(eventoFiscal).not.toHaveBeenCalled();
  });

  it("avisa sobre título já importado com o mesmo contrato, vencimento e valor", async () => {
    const contrato = await contratoWidesys();
    const titulo = await tituloWidesys();
    await banco.tituloFinanceiroLegado.update({ where: { id: titulo.id }, data: { contratoLegadoId: contrato.legadoId } });
    const id = randomUUID();
    const resultado = await salvarRecebimentoManual(id, {}, formulario({ contratoId: `WIDESYS:${contrato.id}`, descricao: "Cobrança", vencimento: titulo.vencimento!, valor: "150,00" }));
    expect(resultado.erro).toContain("título importado");
    expect(await banco.contaReceberContratoLegado.findUnique({ where: { id } })).toBeNull();
    expect(await banco.lancamentoCaixa.findUnique({ where: { id } })).toBeNull();
  });

  it("recusa contrato encerrado e contrato excluído antes de criar a cobrança", async () => {
    const contrato = await contratoWidesys();
    const dados = formulario({ contratoId: `WIDESYS:${contrato.id}`, descricao: "Cobrança", vencimento: "2026-12-10", valor: "100,00" });
    await banco.contratoLegado.update({ where: { id: contrato.id }, data: { situacaoOrigem: "- Encerrado" } });
    await expect(salvarRecebimentoManual(randomUUID(), {}, dados)).resolves.toHaveProperty("erro");
    await banco.contratoLegado.update({ where: { id: contrato.id }, data: { situacaoOrigem: "- Vigente" } });
    await banco.recursoGovernado.create({ data: { tipo: "CONTRATO_LEGADO", origemId: contrato.id, status: "EXCLUIDO", motivo: "Teste", autorId: "teste" } });
    await expect(salvarRecebimentoManual(randomUUID(), {}, dados)).resolves.toHaveProperty("erro");
    expect(await banco.contaReceberContratoLegado.count({ where: { contratoLegadoId: contrato.id } })).toBe(0);
  });
});
