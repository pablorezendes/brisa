import { PrismaClient } from "@prisma/client";
import { copyFileSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { lerFatos } from "./fontes";

vi.mock("server-only", () => ({}));

const data = "2026-11-16";
const captura = { capturadoEm: new Date(data), snapshotHash: "hash-qa", snapshot: "{}" };
const caixa = (id: string) => ({ id, data, tipo: "SAIDA", valor: 30000, mesReferencia: "2026-10", centroCusto: "GERAL", criadoManualBrisa: true });
const titulo = (id: string, valor = 30000) => ({
  ...captura, id, legadoId: id, ultimoItemId: "t" + id, natureza: "PAGAR", escopo: "TITULO_PAGAR",
  competencia: "2026-10", vencimento: "2026-11-16", situacaoNormalizada: "PAGO", valorDevido: valor, valorPago: valor, valorAberto: 0,
});
const movimento = (id: string, valor = -30000) => ({
  ...captura, id, legadoId: id, ultimoItemId: "m" + id, dataMovimento: data, natureza: "SAIDA", valor,
});
const baixa = (id: string, tituloLegadoId: string, movimentoLegadoId: string, valor = 30000) => ({
  ...captura, legadoId: id, ultimoItemId: "b" + id, tituloEscopo: "TITULO_PAGAR", tituloLegadoId, movimentoLegadoId,
  escopo: "BAIXA_PAGAR", natureza: "PAGAMENTO", dataPagamento: data, valor, forma: "PIX",
});
const cnpj = "11222333000181";
const despesa = {
  id: "doc", criadoManualBrisa: true, fornecedorNome: "Prestador teste", fornecedorDocumento: "529.982.247-25",
  tomadorDocumento: cnpj, numero: "001", emissao: "2026-10-05", competencia: "2026-10", total: 30000,
  criadoPorId: "qa", atualizadoPorId: "qa", categoriaRotulo: "Reparos", statusRateio: "CONFERIDO",
};

let db: PrismaClient;
const diretorio = mkdtempSync(join(tmpdir(), "brisa-contabilidade-fontes-"));
const arquivo = join(diretorio, "teste.db");
const modelo = join(diretorio, "modelo.db");
const cliente = (caminho: string) => new PrismaClient({ datasourceUrl: "file:" + caminho.replaceAll("\\", "/") });
beforeAll(async () => {
  const base = cliente(modelo);
  try {
    await criarSchemaSinteticoDespesas(base);
  } finally {
    await base.$disconnect();
  }
}, 60000);
beforeEach(() => {
  copyFileSync(modelo, arquivo);
  db = cliente(arquivo);
});
afterEach(async () => {
  await db.$disconnect();
  unlinkSync(arquivo);
});
afterAll(() => {
  unlinkSync(modelo);
  rmdirSync(diretorio);
});
const consultar = (ate = "2026-11", cnpjs?: string[]) => db.$transaction(tx => lerFatos(tx, ate, new Set(cnpjs)));

describe("Projeção do financeiro para a contabilidade", () => {
  it("considera a competência dos títulos e a data efetiva do caixa, sem somar origens arquivadas, canceladas ou excluídas", async () => {
    await db.tituloFinanceiroLegado.createMany({ data: [
      titulo("1"), { ...titulo("2"), vencimento: "2026-10-17" }, { ...titulo("3"), statusImportacao: "QUARENTENA" },
      { ...titulo("4"), situacaoNormalizada: "CANCELADO" }, { ...titulo("5"), statusImportacao: "AUSENTE_NA_FONTE" },
      { ...titulo("6"), competencia: "2026-12" }, titulo("7"),
    ] });
    await db.movimentoFinanceiroLegado.createMany({ data: [
      { ...movimento("1"), natureza: "TRANSFERENCIA" }, { ...movimento("2"), dataMovimento: "2026-02-31" },
      { ...movimento("3"), dataMovimento: "2026-12-01" }, { ...movimento("4"), statusImportacao: "QUARENTENA" },
    ] });
    await db.lancamentoCaixa.createMany({ data: [caixa("manual"), { ...caixa("arquivo"), criadoManualBrisa: false },
      { ...caixa("paralelo"), tipo: "RECEB_DINHEIRO" }, caixa("excluido")] });
    await db.recursoGovernado.createMany({ data: [
      { tipo: "CAIXA", origemId: "excluido", status: "EXCLUIDO", motivo: "QA", autorId: "qa" },
      { tipo: "TITULO", origemId: "WIDESYS:PAGAR:7", status: "EXCLUIDO", motivo: "QA", autorId: "qa" },
    ] });
    expect(await consultar("2026-10")).toMatchObject([
      { tipo: "PAGAR", data: "2026-10-01", valor: 30000 }, { tipo: "PAGAR", data: "2026-10-17", valor: 30000 },
    ]);
    expect((await consultar()).map(f => f.chave)).toEqual(["WIDESYS:PAGAR:1", "WIDESYS:PAGAR:2", "BRISA:MOVIMENTO:manual"]);
    await expect(consultar("2026-13")).rejects.toThrow("competência");
  });

  it("mantém a diferença de caixa a classificar sem criar uma segunda obrigação ou baixa", async () => {
    await db.tituloFinanceiroLegado.create({ data: titulo("1") });
    await db.baixaFinanceiraLegado.create({ data: baixa("2", "1", "3") });
    await db.movimentoFinanceiroLegado.create({ data: movimento("3", -30800) });
    const fatos = await consultar();
    expect(fatos).toMatchObject([
      { tipo: "PAGAR", valor: 30000 },
      { tipo: "SAIDA", valor: 800, vinculo: null, categoria: "Diferença a classificar" },
      { tipo: "SAIDA", valor: 30000, vinculo: "PAGAR" },
    ]);
    expect(new Set(fatos.map(f => f.grupo))).toEqual(new Set(["WIDESYS:PAGAR:1"]));
    expect(fatos[1].referencia).toBe(fatos[2].referencia);
    expect(fatos).toEqual(await consultar());
  });

  it("recebimento parcial abate somente o título explicitamente ligado, sem inferir pelos valores", async () => {
    await db.tituloFinanceiroLegado.create({ data: { ...titulo("1"), natureza: "RECEBER", escopo: "TITULO_RECEBER",
      valorPago: 10000, valorAberto: 20000, situacaoNormalizada: "PARCIAL" } });
    await db.movimentoFinanceiroLegado.createMany({ data: [
      { ...movimento("10", 10000), natureza: "ENTRADA", tituloEscopo: "TITULO_RECEBER", tituloLegadoId: "1" },
      { ...movimento("11", 10000), natureza: "ENTRADA" },
    ] });
    expect(await consultar()).toMatchObject([
      { tipo: "RECEBER", valor: 30000 }, { tipo: "ENTRADA", valor: 10000, vinculo: "RECEBER", grupo: "WIDESYS:RECEBER:1" },
      { tipo: "ENTRADA", valor: 10000, vinculo: null, grupo: "WIDESYS:MOVIMENTO:11" },
    ]);
    await db.movimentoFinanceiroLegado.updateMany({ data: { tituloEscopo: "TITULO_RECEBER", tituloLegadoId: "1" } });
    const creditos = (await consultar()).filter(f => f.tipo === "ENTRADA");
    expect(creditos).toMatchObject([{ valor: 10000, vinculo: null }, { valor: 10000, vinculo: null }]);
  });

  it("segrega obrigações de uma saída agrupada e preserva o sigilo do conjunto se houver comissão", async () => {
    await db.tituloFinanceiroLegado.createMany({ data: [titulo("1"), titulo("2", 7000)] });
    await db.baixaFinanceiraLegado.createMany({ data: [baixa("1", "1", "m"), baixa("2", "2", "m", 7000)] });
    await db.movimentoFinanceiroLegado.create({ data: movimento("m", -37000) });
    const fatos = await consultar();
    expect(fatos).toHaveLength(4);
    expect(new Set(fatos.map(f => f.chave)).size).toBe(4);
    for (const t of fatos.filter(f => f.tipo === "PAGAR")) {
      expect(fatos.filter(f => f.grupo === t.chave && f.tipo === "SAIDA")).toMatchObject([{ valor: t.valor, vinculo: "PAGAR" }]);
    }
    await db.tituloFinanceiroLegado.update({ where: { id: "1" }, data: { planoContaRotulo: "Comissão" } });
    expect(await consultar()).toEqual([]);
  });

  it("elimina o espelho de pagamento local e conserva somente o restante do movimento importado", async () => {
    await db.lancamentoCaixa.create({ data: caixa("pago") });
    await db.tituloFinanceiroLegado.create({ data: titulo("1") });
    await db.recebimentoWidesysLocal.create({ data: { id: "p", tituloId: "1", lancamentoCaixaId: "pago",
      valor: 30000, via: "PIX", dataPagamento: data, criadoEm: new Date(data), usuarioId: "qa",
      valorDevidoOrigemNaBaixa: 30000, valorPagoOrigemNaBaixa: 0, valorAbertoOrigemNaBaixa: 30000 } });
    const importadoEm = new Date("2026-11-17");
    await db.baixaFinanceiraLegado.create({ data: { ...baixa("1", "1", "2"), importadoEm } });
    await db.movimentoFinanceiroLegado.create({ data: { ...movimento("2"), tituloEscopo: "TITULO_PAGAR", tituloLegadoId: "1", importadoEm } });
    expect(await consultar()).toMatchObject([{ tipo: "PAGAR" }, { tipo: "SAIDA", origem: "BRISA", valor: 30000, vinculo: "PAGAR" }]);
    await db.movimentoFinanceiroLegado.updateMany({ data: { valor: -40000 } });
    expect((await consultar()).filter(f => f.tipo === "SAIDA")).toMatchObject([
      { origem: "BRISA", valor: 30000, vinculo: "PAGAR" }, { origem: "WIDESYS", valor: 10000, vinculo: null },
    ]);
  });

  it("rateia apenas o custo conferido e nunca sugere o CNPJ do fornecedor ou revela documento e conta", async () => {
    await db.empreendimento.createMany({ data: [{ id: "a", nome: "Prédio A" }, { id: "b", nome: "Prédio B" }] });
    await db.lancamentoCaixa.create({ data: { ...caixa("debito"), descricao: "Observação sigilosa" } });
    await db.contaBancaria.create({ data: { id: "banco", apelido: "Banco 1234-5", nomeBanco: "ABC", codigoBanco: "001", agencia: "0031", numero: "12345" } });
    await db.despesaDocumento.create({ data: { ...despesa, lancamentoCaixaId: "debito", contaBancariaId: "banco" } });
    await db.despesaRateio.createMany({ data: [
      { ordem: 1, empreendimentoId: "a", valor: 10000, despesaId: "doc", descricao: "Teste" },
      { ordem: 2, empreendimentoId: "b", valor: 20000, despesaId: "doc", descricao: "Teste" },
    ] });
    const fatos = await consultar("2026-11", [cnpj]);
    expect(fatos).toMatchObject([
      { tipo: "PAGAR", valor: 10000, centro: "Prédio A" }, { tipo: "PAGAR", valor: 20000, centro: "Prédio B" },
      { tipo: "SAIDA", valor: 30000, vinculo: "PAGAR" },
    ]);
    expect(fatos.every(f => f.grupo === "BRISA:PAGAR:doc" && f.cnpjSugerido === cnpj)).toBe(true);
    expect(JSON.stringify(fatos)).not.toMatch(/sigilosa|Prestador|529\.982|1234/);
    await db.despesaDocumento.updateMany({ data: { fornecedorDocumento: cnpj, tomadorDocumento: null } });
    expect((await consultar("2026-11", [cnpj])).every(f => !f.cnpjSugerido)).toBe(true);
    await db.despesaRateio.updateMany({ where: { ordem: 1 }, data: { valor: 10001 } });
    expect(await consultar()).toMatchObject([{ tipo: "PAGAR", valor: 30000 }, { tipo: "SAIDA", valor: 30000 }]);
    await db.despesaRateio.updateMany({ data: { descricao: "Taxa de administração" } });
    expect(await consultar()).toEqual([]);
  });

  it("usa a classificação local da despesa importada somente enquanto o original for o mesmo", async () => {
    const origemChave = "WIDESYS:PAGAR:1";
    await db.tituloFinanceiroLegado.create({ data: { ...titulo("1"), planoContaRotulo: "Manutenção" } });
    await db.empreendimento.create({ data: { id: "a", nome: "Prédio A" } });
    await db.despesaDocumento.create({ data: { ...despesa, origemChave, origemHash: captura.snapshotHash, criadoManualBrisa: false } });
    await db.despesaRateio.create({ data: { ordem: 1, empreendimentoId: "a", valor: 30000, despesaId: "doc", descricao: "Teste" } });
    expect(await consultar("2026-11", [cnpj])).toMatchObject([
      { grupo: origemChave, tipo: "PAGAR", valor: 30000, centro: "Prédio A", categoria: "Reparos", cnpjSugerido: cnpj },
    ]);
    await db.tituloFinanceiroLegado.updateMany({ data: { snapshotHash: "alterado" } });
    const atuais = await consultar("2026-11", [cnpj]);
    expect(atuais).toMatchObject([{ chave: origemChave, tipo: "PAGAR", valor: 30000, centro: "", categoria: "Manutenção" }]);
    expect(atuais[0].cnpjSugerido).toBeUndefined();
    await db.despesaDocumento.updateMany({ data: { restrita: true } });
    expect(await consultar()).toEqual([]);
  });
});
