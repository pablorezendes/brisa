import { PrismaClient } from "@prisma/client";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";
import { decidir } from "@/lib/atualizacao-cadastral/convites";
import { identidade } from "@/lib/atualizacao-cadastral/dados";
import { dadosAluguel, ehAluguelImportado, proprietarioManual } from "./dados-aluguel";
import { ErroFiscal } from "./dominio";
import { completarLacunas, gravarComplemento, listarComplementos } from "./complementos";

vi.mock("server-only", () => ({}));

const pasta = mkdtempSync(join(tmpdir(), "nfse-aluguel-"));
const db = new PrismaClient({ datasources: { db: { url: "file:" + join(pasta, "teste.db").replaceAll("\\", "/") } } });
const dia = "2026-12-10";
const mes = "2026-12";
const capturadoEm = new Date("2026-12-05T12:00:00.000Z");
const base = { snapshot: "{}", snapshotHash: "teste", capturadoEm };
const ler = (origem: string, id: string) => db.$transaction(tx => dadosAluguel(tx, origem, id));
const excluir = (tipo: string, origemId: string) =>
  db.recursoGovernado.create({ data: { tipo, origemId, status: "EXCLUIDO", motivo: "teste", autorId: "adm" } });

beforeAll(async () => {
  await criarSchemaSinteticoDespesas(db);
  await db.empreendimento.create({ data: { id: "a", nome: "Azul" } });
  await db.regraComissao.create({ data: { empreendimentoId: "a", vigencia: "2026-01", taxaBps: 825, usuarioId: "adm" } });
  await db.unidade.create({ data: { id: "u", identificacao: "APT", empreendimentoId: "a" } });
  await db.locatario.create({ data: { id: "l", nome: "Cliente", nomeNorm: "CLIENTE", email: "teste@example.org",
    cpfCnpj: "529.982.247-25", cidade: "Goiânia", uf: "go" } });
  await db.contrato.create({ data: { id: "c", unidadeId: "u", locatarioId: "l" } });
  for (const [legadoId, papel, cpfCnpj] of [["O", "PROPRIETARIO", "11.222.333/0001-81"], ["I", "INQUILINO", "123"]]) {
    const cadastro = { legadoId, snapshot: "{}", snapshotHash: legadoId };
    const email = legadoId.toLowerCase() + "@example.org";
    await db.pessoa.create({ data: { ...cadastro, id: "p-" + legadoId, nome: papel, nomeNorm: papel, cpfCnpj, cidade: "Goiânia",
      papeis: { create: { ...cadastro, papel } }, emails: { create: { ...cadastro, email, emailNorm: email } } } });
  }
  await db.imovelLegado.create({ data: { id: "imovel", ...base, legadoId: "12", cidade: "Goiânia", uf: "GO", endereco: "Rua A", cep: "74.000-000" } });
  await db.contratoLegado.create({ data: { ...base, id: "cl", legadoId: "100", ultimoItemId: "c", situacaoOrigem: "Ativo",
    imovelLegadoId: "12", valorAdministracao: 9000, partes: { create: [
      { ...base, legadoId: "p1", ultimoItemId: "1", contratoLegadoId: "100", papel: "PROPRIETARIO", pessoaLegadoId: "O", percentual: "100.00" },
      { ...base, legadoId: "p2", ultimoItemId: "2", contratoLegadoId: "100", papel: "INQUILINO", pessoaLegadoId: "I" },
    ] } } });
});

afterAll(async () => {
  await db.$disconnect();
  for (const ext of ["", "-journal", "-wal", "-shm"]) rmSync(join(pasta, "teste.db" + ext), { force: true });
  rmdirSync(pasta);
});

describe("base fiscal comprovada do aluguel", () => {
  it("só projeta o cadastro aprovado da pessoa vinculada ao inquilino e bloqueia vínculos divergentes", async () => {
    const pessoa = await db.pessoa.create({ data: {
      ...base, legadoId: "nativo", origem: "BRISA", nome: "Pessoa teste", nomeNorm: "PESSOA TESTE", cpfCnpj: "52998224725",
    } });
    const locatario = await db.locatario.create({ data: {
      nome: "Cliente original", nomeNorm: "CLIENTE ORIGINAL", pessoaId: pessoa.id,
      cpfCnpj: "529.982.247-25", email: "original@example.org",
    } });
    const contrato = await db.contrato.create({ data: { unidadeId: "u", locatarioId: locatario.id } });
    const r = await db.recebimento.create({ data: {
      contratoId: contrato.id, empreendimentoId: "a", criadoManualBrisa: true, aluguelFiscal: true,
      mesLancamento: mes, competencia: mes, valor: 15000,
    } });
    const convite = await db.conviteAtualizacao.create({ data: {
      id: "convite-teste", tokenHash: "teste", identidade: identidade(pessoa), pessoaId: pessoa.id, abertoPara: pessoa.id,
      criadoPor: "adm", estado: "RESPONDIDO", expiraEm: new Date("2026-12-31T20:00:00Z"),
      dados: JSON.stringify({
        nome: "Cliente atualizado", cpfCnpj: pessoa.cpfCnpj, email: "fiscal@example.org", telefone: "",
        endereco: "Rua de teste", numeroEndereco: "10", complementoEndereco: "", bairro: "Centro",
        cep: "70000000", cidade: "Brasília", uf: "DF",
      }),
    } });
    const lerNativo = () => ler("RECEBIMENTO", r.id);
    expect((await lerNativo()).inquilino).toMatchObject({ nome: locatario.nome, email: locatario.email });
    await db.$transaction(tx => decidir(tx, pessoa.id, convite.id, convite.atualizadoEm.toISOString(), "aprovar", "adm"));
    expect((await lerNativo()).inquilino).toMatchObject({
      nome: "Cliente atualizado", documento: "52998224725", email: "fiscal@example.org",
      logradouro: "Rua de teste", numero: "10", municipio: "5300108",
    });
    const where = { id: locatario.id };
    expect(await db.locatario.findUniqueOrThrow({ where })).toEqual(locatario);
    await db.locatario.update({ where, data: { cpfCnpj: "12345678000195" } });
    await expect(lerNativo()).rejects.toThrow("documento");
    await db.locatario.update({ where, data: { cpfCnpj: locatario.cpfCnpj } });
    await db.pessoa.update({ where: { id: pessoa.id }, data: { nome: "Outra pessoa" } });
    await expect(lerNativo()).rejects.toThrow("identificação mudou");
    await db.pessoa.update({ where: { id: pessoa.id }, data: { nome: pessoa.nome } });
    await excluir("PESSOA", pessoa.id);
    await expect(lerNativo()).rejects.toThrow(ErroFiscal);
  });

  it("completa apenas campos ausentes, exige versão atual e preserva a próxima importação", async () => {
    const itens = await listarComplementos(db, [{ chave: "WIDESYS:cl" }]);
    const item = itens.find(i => i.chave === "IMOVEL:imovel")!;
    expect(item.campos.map(c => c.nome)).toContain("numeroEndereco");
    expect(item.campos.map(c => c.nome)).not.toContain("endereco");
    const form = new FormData();
    form.set("chave", item.chave);
    form.set("versao", item.versao);
    form.set("numeroEndereco", "45");
    form.set("endereco", "Outro");
    await expect(gravarComplemento(db, form, "adm")).rejects.toThrow("Confirme");
    form.set("confirmar", "on");
    await gravarComplemento(db, form, "adm");
    const imovel = await db.imovelLegado.findUniqueOrThrow({ where: { id: "imovel" } });
    expect(imovel.numeroEndereco).toBeNull();
    expect(await completarLacunas(db, imovel)).toMatchObject({ endereco: "Rua A", numeroEndereco: "45" });
    expect(await completarLacunas(db, { ...imovel, numeroEndereco: "46" })).toMatchObject({ numeroEndereco: "46" });
    expect(await completarLacunas(db, { ...imovel, legadoId: "outra-origem" })).toMatchObject({ numeroEndereco: null });
    await expect(gravarComplemento(db, form, "adm")).rejects.toThrow("mudaram");
    await db.complementoFiscal.delete({ where: { chave: item.chave } });
  });

  it("usa o e-mail fiscal apenas enquanto o Widesys não informa o principal", async () => {
    const original = await db.pessoaEmail.findFirstOrThrow({ where: { pessoaId: "p-O" } });
    await db.pessoaEmail.update({ where: { id: original.id }, data: { email: "" } });
    const itens = await listarComplementos(db, [{ chave: "WIDESYS:cl" }]);
    const item = itens.find(i => i.chave === "PESSOA:p-O")!;
    const form = new FormData();
    form.set("chave", item.chave);
    form.set("versao", item.versao);
    form.set("confirmar", "on");
    form.set("email", "endereço inválido");
    await expect(gravarComplemento(db, form, "adm")).rejects.toThrow("e-mail");
    form.set("email", "fiscal@example.org");
    await gravarComplemento(db, form, "adm");
    expect((await proprietarioManual(db, "p-O"))?.email).toBe("fiscal@example.org");
    await db.pessoaEmail.update({ where: { id: original.id }, data: { email: original.email } });
    expect((await proprietarioManual(db, "p-O"))?.email).toBe("o@example.org");
    await db.complementoFiscal.delete({ where: { chave: item.chave } });
  });

  it("reconhece a quitação Sicoob sem repetir a baixa e bloqueia título excluído ou sem marcação", async () => {
    await db.recebimento.create({ data: { id: "r", contratoId: "c", empreendimentoId: "a", criadoManualBrisa: true,
      mesLancamento: mes, competencia: mes, valor: 10000, iptu: 1000, cond: 2000, taxaComissaoBps: 825, recebido: 13000,
      pagamentos: { create: { chaveIdempotencia: "pago", valor: 13000, dataPagamento: dia, conciliadoEm: new Date(), boletoId: "bol" } } } });
    await db.boleto.create({ data: { id: "bol", recebimentoId: "r", contaBancariaId: "conta", chaveIdempotencia: "bol", seuNumero: "1",
      numeroClienteBanco: 1, numeroContaBanco: 1, codigoModalidadeBanco: 1, especieDocumentoBanco: "DM", pagadorNome: "Cliente",
      pagadorCpfCnpj: "52998224725", dataVencimento: dia, valor: 13000, valorPago: 13000, ambienteBanco: "PRODUCAO",
      status: "LIQUIDADO", conciliacaoStatus: "CONCILIADO" } });
    await expect(ler("RECEBIMENTO", "r")).rejects.toThrow(ErroFiscal);
    await db.recebimento.update({ where: { id: "r" }, data: { aluguelFiscal: true } });
    expect(await ler("RECEBIMENTO", "r")).toMatchObject({ contratoId: "c", legado: false, aluguel: 10000, taxaBps: 825,
      quitado: true, proprietario: null, inquilino: { documento: "52998224725", municipio: "5208707", email: "teste@example.org" } });
    await db.boleto.update({ where: { id: "bol" }, data: { conciliacaoStatus: "DIVERGENTE" } });
    await expect(ler("RECEBIMENTO", "r")).rejects.toThrow(ErroFiscal);
    await db.boleto.update({ where: { id: "bol" }, data: { conciliacaoStatus: "CONCILIADO" } });
    await excluir("TITULO", "BRISA:RECEBER:r");
    await expect(ler("RECEBIMENTO", "r")).rejects.toThrow(ErroFiscal);
  });

  it("permite selecionar manualmente apenas proprietário ativo e autorizado", async () => {
    expect(await proprietarioManual(db, "p-I")).toBeNull();
    expect(await proprietarioManual(db, "p-O")).toMatchObject({ documento: "11222333000181", email: "o@example.org" });
    await db.pessoa.create({ data: { id: "ex", ...base, legadoId: "ex", nome: "Ex", nomeNorm: "EX",
      papeis: { create: { papel: "PROPRIETARIO", legadoId: "ex", snapshot: "{}", snapshotHash: "ex" } } } });
    await excluir("PESSOA", "ex");
    expect(await proprietarioManual(db, "ex")).toBeNull();
  });

  it("exige classificação explícita da conta do Brisa e lê o contrato importado pela chave local", async () => {
    await db.contaReceberContratoLegado.create({ data: { id: "br", contratoLegadoId: "cl", descricao: "Aluguel", valor: 13000,
      competencia: mes, vencimento: dia, chaveDuplicidade: "br", usuarioId: "adm" } });
    await expect(ler("CONTA_LEGADO", "br")).rejects.toThrow(ErroFiscal);
    await db.aluguelContratoLegado.create({ data: { contaId: "br", empreendimentoId: "a", iptu: 1000, cond: 2000, taxaBps: 735 } });
    expect(await ler("CONTA_LEGADO", "br")).toMatchObject({ contratoId: "cl", legado: true, aluguel: 10000, quitado: false,
      proprietario: { documento: "11222333000181", municipio: "" }, inquilino: { documento: "", email: "i@example.org" },
      imovel: { logradouro: "Rua A", municipio: "5208707", cep: "74000000" }, taxaBps: 735 });
    await db.contratoParteLegado.updateMany({ where: { papel: "PROPRIETARIO" }, data: { percentual: "50" } });
    try { expect((await ler("CONTA_LEGADO", "br")).proprietario).toBeNull(); }
    finally { await db.contratoParteLegado.updateMany({ where: { papel: "PROPRIETARIO" }, data: { percentual: "100" } }); }
  });

  it("só considera quitada a conta com todas as baixas válidas e as entradas correspondentes no caixa", async () => {
    const contaId = "parcial";
    await db.contaReceberContratoLegado.create({ data: { id: contaId, contratoLegadoId: "cl", descricao: "Aluguel", valor: 13000,
      competencia: mes, vencimento: dia, chaveDuplicidade: contaId, usuarioId: "adm",
      aluguel: { create: { empreendimentoId: "a", iptu: 1000, cond: 2000, taxaBps: 825 } } } });
    for (const valor of [8000, 5000]) {
      const id = "baixa-" + valor;
      await db.lancamentoCaixa.create({ data: { id, data: dia, mesReferencia: mes, centroCusto: "GERAL", tipo: "ENTRADA", valor } });
      await db.baixaContaReceberContratoLegado.create({ data: { id, contaId, lancamentoCaixaId: id, valor, dataPagamento: dia, via: "PIX", usuarioId: "adm" } });
      await db.contaReceberContratoLegado.update({ where: { id: contaId }, data: { recebido: { increment: valor } } });
      expect(await ler("CONTA_LEGADO", contaId)).toMatchObject({ aluguel: 10000, quitado: valor === 5000 });
    }
    await excluir("CAIXA", "baixa-8000");
    await expect(ler("CONTA_LEGADO", contaId)).rejects.toThrow(ErroFiscal);
  });

  it("separa repasses e juros, usa taxa local e não soma novamente o espelho importado", async () => {
    const snapshot = JSON.stringify({ campos: { valor_aluguel_azul: ["100,00"], iptu_administrado: ["10,00"],
      condominio_administrado: ["8,00"], tarifa_bancaria: ["2,00"], multa: ["2,00"], juros: ["1,00"] } });
    await db.tituloFinanceiroLegado.create({ data: { ...base, id: "t", snapshot, legadoId: "101", ultimoItemId: "t",
      natureza: "RECEBER", escopo: "TITULO_RECEBER", vencimento: dia, valorDevido: 12300, valorPago: 0, valorAberto: 12300,
      situacaoNormalizada: "PENDENTE", planoContaRotulo: "Aluguel Azul", contratoLegadoId: "100",
      pessoaLegadoId: "I", contrapartePapelOrigem: "INQUILINO", multa: 200, juros: 100 } });
    expect(await ehAluguelImportado(db, "t")).toBe(true);
    await expect(ler("TITULO_WIDESYS", "t")).rejects.toThrow(ErroFiscal);
    await db.lancamentoCaixa.create({ data: { id: "caixa", mesReferencia: mes, centroCusto: "GERAL", tipo: "ENTRADA", valor: 12300, data: dia } });
    await db.recebimentoWidesysLocal.create({ data: { id: "local", tituloId: "t", lancamentoCaixaId: "caixa", valor: 12300,
      dataPagamento: dia, via: "PIX", usuarioId: "adm", valorDevidoOrigemNaBaixa: 12300, valorPagoOrigemNaBaixa: 0,
      valorAbertoOrigemNaBaixa: 12300, criadoEm: new Date("2026-12-10T14:00:00Z") } });
    const inicial = await ler("TITULO_WIDESYS", "t");
    expect(inicial).toMatchObject({ contratoId: "cl", legado: true, aluguel: 10000, quitado: true, taxaBps: 825, competencia: mes });
    await db.baixaFinanceiraLegado.create({ data: { ...base, legadoId: "b", ultimoItemId: "b", natureza: "RECEBIMENTO",
      escopo: "BAIXA_RECEBER", tituloEscopo: "TITULO_RECEBER", tituloLegadoId: "101", movimentoLegadoId: "m", valor: 12300,
      dataPagamento: dia, forma: "PIX", importadoEm: new Date("2026-12-11T14:00:00Z") } });
    const where = { id: "t" };
    await db.tituloFinanceiroLegado.update({ where, data: { valorPago: 12300, valorAberto: 0, situacaoNormalizada: "PAGO" } });
    expect(await ler("TITULO_WIDESYS", "t")).toEqual(inicial);
    await db.tituloFinanceiroLegado.update({ where, data: { snapshot: snapshot.replace("100,00", "101,00"), desconto: 100 } });
    await expect(ler("TITULO_WIDESYS", "t")).rejects.toThrow(ErroFiscal);
    await db.tituloFinanceiroLegado.update({ where, data: { snapshot: "{}" } });
    await expect(ler("TITULO_WIDESYS", "t")).rejects.toThrow(ErroFiscal);
    await db.tituloFinanceiroLegado.update({ where, data: { planoContaRotulo: "Reembolso" } });
    expect(await ehAluguelImportado(db, "t")).toBe(false);
  });
});
