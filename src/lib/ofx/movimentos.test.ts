import { PrismaClient } from "@prisma/client";
import { copyFileSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { movimentosParaConciliar } from "./movimentos";

const data = "2026-12-01";
const captura = { capturadoEm: new Date(data), snapshotHash: "teste", snapshot: "{}" };
const conta = { id: "principal", nomeBanco: "Banco teste", codigoBanco: "756", agencia: "1234", numero: "568-7", apelido: "Conta teste" };
const caixa = (id: string) => ({ id, data, tipo: "SAIDA", valor: 4080, descricao: "Serviço", mesReferencia: "2026-12",
  centroCusto: "GERAL", criadoManualBrisa: true });
const legado = (id: string) => ({ ...captura, id, legadoId: id, ultimoItemId: "item-" + id, contaBancariaLegadoId: "3",
  dataMovimento: data, natureza: "ENTRADA", valor: 4080, descricao: "PIX" });
function registro(numero: string) {
  const controls = Object.entries({ banco_id: "756", numero_agencia: "01234", numero_conta: numero })
    .map(([nome, value]) => ({ id: "jform_" + nome, name: `jform[${nome}]`, value }));
  return { ...captura, origem: "WIDESYS", modulo: "contas", legadoId: "3", ultimoItemId: "item-conta",
    snapshot: JSON.stringify({ raw: { controls } }) };
}

let db: PrismaClient;
const diretorio = mkdtempSync(join(tmpdir(), "brisa-ofx-caixa-"));
const arquivo = join(diretorio, "teste.db");
const modelo = join(diretorio, "modelo.db");
const cliente = (caminho: string) => new PrismaClient({ datasourceUrl: "file:" + caminho.replaceAll("\\", "/") });
beforeAll(async () => {
  const base = cliente(modelo);
  try {
    await criarSchemaSinteticoDespesas(base);
    await base.contaBancaria.create({ data: conta });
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
const obter = (perfil = "ADMINISTRADOR") => db.$transaction(tx => movimentosParaConciliar(tx, perfil));

describe("Caixa efetivo para conciliar OFX", () => {
  it("usa os movimentos vigentes, sem somar planilhas, transferências, exclusões e registros informativos", async () => {
    await db.catalogoLegadoRegistro.create({ data: registro("0005687") });
    await db.movimentoFinanceiroLegado.createMany({ data: [
      legado("credito"), { ...legado("ausente"), statusImportacao: "AUSENTE_NA_FONTE" },
      { ...legado("transferencia"), natureza: "TRANSFERENCIA" }, { ...legado("erro"), statusImportacao: "QUARENTENA" },
    ] });
    await db.lancamentoCaixa.createMany({ data: [
      caixa("avulso"), { ...caixa("planilha"), criadoManualBrisa: false }, caixa("removido"),
      { ...caixa("paralelo"), tipo: "RECEB_DINHEIRO" }, { ...caixa("sem-data"), data: null },
    ] });
    await db.recursoGovernado.create({ data: { tipo: "CAIXA", origemId: "removido", status: "EXCLUIDO", motivo: "QA", autorId: "qa" } });
    expect(await obter()).toEqual([
      { chave: "BRISA:MOVIMENTO:avulso", descricao: "Serviço", valor: -4080, data, contaId: null },
      { chave: "WIDESYS:MOVIMENTO:credito", descricao: "PIX", valor: 4080, data, contaId: conta.id },
    ]);
  });

  it("não oferece movimentos de uma conta incompatível, ambígua ou com layout divergente", async () => {
    await db.movimentoFinanceiroLegado.create({ data: legado("m") });
    const bloqueio = [{ contaId: null, contaIncompativel: true }];
    expect(await obter()).toMatchObject(bloqueio);
    await db.configuracaoCobrancaSicoob.create({ data: {
      contaBancariaId: conta.id, contaLiquidacaoLegadoId: 3, capturadoEm: new Date(data), agenciaRemessa: conta.agencia,
      numeroContaCorrenteApi: "5687", carteiraLegada: "1", numeroCliente: "123", codigoEspecieDocumento: "DS", escopos: "",
    } });
    expect(await obter()).toMatchObject([{ contaId: conta.id }]);
    await db.catalogoLegadoRegistro.create({ data: registro("5688") });
    await db.contaBancaria.create({ data: { ...conta, id: "outra", numero: "5688" } });
    expect(await obter()).toMatchObject(bloqueio);
    await db.configuracaoCobrancaSicoob.deleteMany();
    expect(await obter()).toMatchObject([{ contaId: "outra" }]);
    await db.contaBancaria.create({ data: { ...conta, id: "duplicada", numero: "568-8" } });
    expect(await obter()).toMatchObject(bloqueio);
  });

  it("conserva a conta da saída manual e oculta comissões mesmo sob descrição genérica", async () => {
    await db.lancamentoCaixa.create({ data: caixa("debito") });
    await db.despesaDocumento.create({ data: { fornecedorNome: "Teste", tomadorNome: "QA", numero: "1", emissao: data,
      competencia: "2026-12", total: 4080, criadoPorId: "qa", atualizadoPorId: "qa", criadoManualBrisa: true,
      lancamentoCaixaId: "debito", contaBancariaId: conta.id, restrita: true } });
    expect(await obter()).toMatchObject([{ contaId: conta.id, valor: -4080 }]);
    expect(await obter("FINANCEIRO")).toEqual([]);
    await db.despesaDocumento.updateMany({ data: { restrita: false } });
    expect(await obter("FINANCEIRO")).toMatchObject([{ contaId: conta.id }]);
    expect(await obter("SOCIO")).toEqual([]);
    await db.contaBancaria.updateMany({ data: { ativa: false } });
    expect(await obter()).toMatchObject([{ contaId: null, contaIncompativel: true }]);
  });

  it("baixa espelhada mantém uma única saída local e usa só o restante de um movimento agrupado", async () => {
    await db.catalogoLegadoRegistro.create({ data: registro("5687") });
    await db.lancamentoCaixa.create({ data: caixa("pago") });
    const titulo = { ...captura, id: "t", legadoId: "42", natureza: "PAGAR", escopo: "TITULO_PAGAR", ultimoItemId: "item-t",
      valorDevido: 4080, valorPago: 4080, valorAberto: 0, situacaoNormalizada: "PAGO" };
    await db.tituloFinanceiroLegado.create({ data: titulo });
    await db.recebimentoWidesysLocal.create({ data: { id: "p", tituloId: titulo.id, lancamentoCaixaId: "pago",
      valor: 4080, via: "PIX", dataPagamento: data, criadoEm: new Date(data), usuarioId: "qa",
      valorDevidoOrigemNaBaixa: 4080, valorPagoOrigemNaBaixa: 0, valorAbertoOrigemNaBaixa: 4080 } });
    const origem = { tituloEscopo: titulo.escopo, tituloLegadoId: titulo.legadoId, importadoEm: new Date("2026-12-02") };
    await db.baixaFinanceiraLegado.create({ data: { ...captura, ...origem, legadoId: "b", ultimoItemId: "item-b",
      escopo: "BAIXA_PAGAR", natureza: "PAGAMENTO", movimentoLegadoId: "m", dataPagamento: data, valor: 4080, forma: "PIX" } });
    await db.movimentoFinanceiroLegado.create({ data: { ...legado("m"), ...origem, valor: -4080, natureza: "SAIDA" } });
    expect(await obter()).toMatchObject([{ chave: "BRISA:MOVIMENTO:pago", valor: -4080, contaId: conta.id }]);
    await db.movimentoFinanceiroLegado.updateMany({ data: { valor: -8080 } });
    const movimentos = await obter();
    expect(movimentos.map(m => m.valor)).toEqual([-4080, -4000]);
    await db.tituloFinanceiroLegado.updateMany({ data: { planoContaRotulo: "Comissão" } });
    expect(await obter("FINANCEIRO")).toEqual([]);
  });
});
