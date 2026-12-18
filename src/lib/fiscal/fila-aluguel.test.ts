import { PrismaClient } from "@prisma/client";
import { mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { hashConfiguracaoFiscal, PARAMETROS_VAZIOS } from "./dominio";
import { registrarEventoDeAluguel } from "./eventos-aluguel";
import { processarFilaFiscal } from "./fila-aluguel";
import { gerenciarAlugueis } from "./gestao-aluguel";

const mocks = vi.hoisted(() => ({ banco: null as PrismaClient | null, focus: vi.fn(), email: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ get prisma() { return mocks.banco; } }));
vi.mock("./acesso", () => ({ exigirAcessoFiscal: vi.fn() }));
vi.mock("./focus", () => ({
  chamarFocusFiscal: mocks.focus,
  infraestruturaFiscal: () => ({ token: true, producaoLiberada: true }),
}));
vi.mock("./email-automatico", () => ({ enviarEmailFiscal: mocks.email, situacaoEmailFiscal: async () => ({ pronto: false, motivo: "E-mail desativado." }) }));

// Apenas os serviços externos são simulados. Regra, contrato, DPS, fila e
// autorizações usam o mesmo Prisma do worker sobre uma base vazia de teste.
let db: PrismaClient;
let pasta: string;
const email = "dono@empresa.example";
const autorizada = { status: "AUTORIZADA", numero: "42", urlDocumento: "https://www.nfse.gov.br/teste" };
const regra = { tipo: "ADMINISTRACAO", consumidorFinal: "0", ibge: "", proprietarioId: "dono" };
const parametros = {
  ...PARAMETROS_VAZIOS, codigoTributacaoNacional: "171201", codigoTributacaoMunicipal: "023",
  codigoNbs: "115022000", opcaoSimples: "1", regimeEspecial: "0", codigoIndicadorOperacao: "100301",
  cstIbsCbs: "000", classificacaoIbsCbs: "000001", tributosModo: "NAO_INFORMAR", serieDps: "4", proximoDps: "73",
};

beforeAll(async () => {
  vi.stubEnv("FISCAL_FILA_ATIVA", "1");
  pasta = mkdtempSync(join(tmpdir(), "brisa-fila-fiscal-"));
  db = new PrismaClient({ datasources: { db: { url: "file:" + join(pasta, "teste.db").replaceAll("\\", "/") } } });
  mocks.banco = db;
  await criarSchemaSinteticoDespesas(db);
  await db.usuario.create({ data: { id: "admin", nome: "Teste", usuario: "teste", senhaHash: "-", perfil: "ADMINISTRADOR" } });
  const origem = { legadoId: "1", snapshot: "{}", snapshotHash: "-" };
  await db.pessoa.create({ data: {
    ...origem, id: "dono", nome: "Proprietário teste", nomeNorm: "PROPRIETARIO TESTE", cpfCnpj: "12345678000195",
    bairro: "Centro", cep: "74000000", endereco: "Rua de teste", numeroEndereco: "42", cidade: "Goiânia", uf: "GO",
    papeis: { create: { ...origem, papel: "PROPRIETARIO" } },
    emails: { create: { ...origem, email, emailNorm: email, principal: true } },
  } });
  await db.contrato.create({ data: {
    id: "c1", locatario: { create: { nome: "Teste", nomeNorm: "TESTE" } },
    unidade: { create: { identificacao: "01", empreendimento: { create: { id: "e1", nome: "TESTE" } } } },
  } });
  await db.recebimento.create({ data: {
    id: "r1", contratoId: "c1", empreendimentoId: "e1", criadoManualBrisa: true, aluguelFiscal: true,
    competencia: "2026-01", mesLancamento: "2026-01", valor: 150000, iptu: 25000, cond: 50000, taxaComissaoBps: 1000,
    recebido: 225000, entradasManuais: { create: { centroCusto: "GERAL", tipo: "ENTRADA", valor: 225000, mesReferencia: "2026-01" } },
  } });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db?.$disconnect();
  if (pasta) {
    for (const nome of ["teste.db", "teste.db-journal", "teste.db-wal", "teste.db-shm"]) rmSync(join(pasta, nome), { force: true });
    rmdirSync(pasta);
  }
});

async function configurar(ambiente: "PRODUCAO" | "HOMOLOGACAO") {
  const dados = {
    ambiente, habilitada: true, homologacaoValidada: ambiente === "PRODUCAO",
    emitenteCnpj: "11222333000181", inscricaoMunicipal: "123", razaoSocial: "Emitente de teste",
    parametros: JSON.stringify(parametros),
  };
  const config = await db.configuracaoFiscal.upsert({ where: { id: "goiania" }, create: dados, update: dados });
  const automacao = {
    ambiente, ativa: true, autorizadoPor: "admin", contratos: JSON.stringify({ "BRISA:c1": regra }),
    locacao: "{}", configHash: hashConfiguracaoFiscal(config),
  };
  await db.automacaoFiscal.upsert({ where: { id: "goiania" }, create: automacao, update: automacao });
}

beforeEach(async () => {
  mocks.focus.mockReset().mockResolvedValue(autorizada);
  mocks.email.mockReset().mockResolvedValue({ estado: "ENVIADO", motivo: "Aceito", provedorId: "mensagem" });
  await db.$transaction([
    db.eventoFiscal.deleteMany(), db.emissaoAluguel.deleteMany(), db.notaFiscalServico.deleteMany(),
    db.pessoaEmail.updateMany({ data: { email } }), db.usuario.updateMany({ data: { ativo: true } }),
  ]);
  await configurar("HOMOLOGACAO");
});

const evento = (tipo: "FATURAMENTO" | "QUITACAO" = "FATURAMENTO") =>
  db.$transaction(tx => registrarEventoDeAluguel(tx, {
    origem: "RECEBIMENTO", origemId: "r1", evento: tipo,
    data: "2026-01-10", canal: tipo === "FATURAMENTO" ? "BRISA" : "SICOOB",
  }));
const fila = (ambiente = "PRODUCAO") => db.emissaoAluguel.findFirstOrThrow({ where: { ambiente } });

async function homologar() {
  await evento();
  await processarFilaFiscal();
  expect(await fila("HOMOLOGACAO")).toMatchObject({ estado: "TESTADA", reserva: null });
  expect(mocks.email).not.toHaveBeenCalled();
  expect(mocks.focus).toHaveBeenCalledTimes(1);
  mocks.focus.mockClear();
  await configurar("PRODUCAO");
}

async function formulario(acao: string) {
  const auto = await db.automacaoFiscal.findUniqueOrThrow({ where: { id: "goiania" } });
  const form = new FormData();
  form.set("acao", acao);
  form.set("versao", auto.atualizadoEm.toISOString());
  form.set("configHash", auto.configHash);
  form.set("contratos", auto.contratos);
  return form;
}

describe("gestão da automação", () => {
  it("permite preparar as regras sem emitir e exige confirmação para ativar", async () => {
    await gerenciarAlugueis(await formulario("salvar"), "admin");
    await evento();
    expect(await db.emissaoAluguel.count()).toBe(0);
    const ativar = await formulario("ativar");
    await expect(gerenciarAlugueis(ativar, "admin")).rejects.toThrow("confirmação");
    ativar.set("confirmar", "on");
    await gerenciarAlugueis(ativar, "admin");
    await evento();
    await gerenciarAlugueis(await formulario("pausar"), "admin");
    expect(await processarFilaFiscal()).toBe(0);
    expect(await db.emissaoAluguel.count()).toBe(1);
    expect(mocks.focus).not.toHaveBeenCalled();
  });

  it("rejeita alterações concorrentes e contratos ou proprietários inválidos", async () => {
    const form = await formulario("salvar");
    form.set("contratos", JSON.stringify({ "BRISA:outro": regra }));
    await expect(gerenciarAlugueis(form, "admin")).rejects.toThrow("tomador");
    form.set("contratos", JSON.stringify({ "BRISA:c1": { ...regra, proprietarioId: "outro" } }));
    await expect(gerenciarAlugueis(form, "admin")).rejects.toThrow("tomador");
    form.set("configHash", "alterado");
    await expect(gerenciarAlugueis(form, "admin")).rejects.toThrow("configuração mudou");
  });

  it("bloqueia a ativação em produção sem canal de e-mail", async () => {
    await homologar();
    const ativar = await formulario("ativar");
    ativar.set("confirmar", "on");
    await expect(gerenciarAlugueis(ativar, "admin")).rejects.toThrow("E-mail desativado");
  });

  it("retoma uma pendência corrigida na mesma cobrança e não permite repetir um teste concluído", async () => {
    await db.pessoaEmail.updateMany({ data: { email: "" } });
    await evento();
    await processarFilaFiscal();
    const e = await fila("HOMOLOGACAO");
    expect(e.estado).toBe("PENDENCIA");
    await db.pessoaEmail.updateMany({ data: { email } });
    const form = await formulario("revalidar");
    form.set("confirmar", "on");
    form.set("item", e.id);
    form.set("versaoItem", e.atualizadoEm.toISOString());
    await gerenciarAlugueis(form, "admin");
    await processarFilaFiscal();
    expect((await fila("HOMOLOGACAO")).estado).toBe("TESTADA");
    await expect(gerenciarAlugueis(form, "admin")).rejects.toThrow("indisponível");
    expect(mocks.focus).toHaveBeenCalledTimes(1);
  });
});

describe("fila automática de NFS-e do aluguel", () => {
  it("ignora eventos sem adesão do contrato ou com a automação desligada", async () => {
    await db.automacaoFiscal.update({ where: { id: "goiania" }, data: { contratos: "{}" } });
    await evento();
    await configurar("HOMOLOGACAO");
    await db.automacaoFiscal.update({ where: { id: "goiania" }, data: { ativa: false } });
    await evento("QUITACAO");
    expect(await db.emissaoAluguel.count()).toBe(0);
    expect(await processarFilaFiscal()).toBe(0);
    expect(mocks.focus).not.toHaveBeenCalled();
  });

  it("não reserva DPS se o administrador perdeu o acesso após o faturamento", async () => {
    await evento();
    await db.usuario.update({ where: { id: "admin" }, data: { ativo: false } });
    await processarFilaFiscal();
    expect(await fila("HOMOLOGACAO")).toMatchObject({ estado: "PENDENCIA", notaId: null });
    expect(await db.notaFiscalServico.count()).toBe(0);
    expect(mocks.focus).not.toHaveBeenCalled();
  });

  it("reserva uma DPS na homologação, mesmo com faturamento, LIQUI e reprocessamento", async () => {
    await evento();
    await evento("QUITACAO");
    await Promise.all([processarFilaFiscal(), processarFilaFiscal()]);
    await evento("QUITACAO");
    expect(await processarFilaFiscal()).toBe(0);
    expect(await db.emissaoAluguel.count()).toBe(1);
    expect(await db.notaFiscalServico.count()).toBe(1);
    expect(await fila("HOMOLOGACAO")).toMatchObject({ estado: "TESTADA", evento: "FATURAMENTO" });
    expect(mocks.focus).toHaveBeenCalledExactlyOnceWith("EMITIR", "HOMOLOGACAO", expect.any(String), "11222333000181",
      expect.objectContaining({ numero_dps: 73, valor_servico: 150, cnpj_tomador: "12345678000195" }), false);
    expect(mocks.email).not.toHaveBeenCalled();
    const config = await db.configuracaoFiscal.findUniqueOrThrow({ where: { id: "goiania" } });
    expect(JSON.parse(config.parametros).proximoDps).toBe("74");
  });

  it("bloqueia produção sem prova da homologação exigida", async () => {
    await configurar("PRODUCAO");
    await evento();
    await processarFilaFiscal();
    expect(await fila()).toMatchObject({ estado: "PENDENCIA", notaId: null, motivo: expect.stringContaining("homologação") });
    expect(mocks.focus).not.toHaveBeenCalled();
    expect(mocks.email).not.toHaveBeenCalled();
  });

  it("uma quitação em produção emite uma única nota e só envia o e-mail após autorização", async () => {
    await homologar();
    await evento("QUITACAO");
    await processarFilaFiscal(1);
    expect(await fila()).toMatchObject({ estado: "EMAIL", canal: "SICOOB" });
    expect(mocks.email).not.toHaveBeenCalled();
    await evento();
    await Promise.all([processarFilaFiscal(), processarFilaFiscal()]);
    await evento("QUITACAO");
    expect(await processarFilaFiscal()).toBe(0);
    const nota = await db.notaFiscalServico.findFirstOrThrow({ where: { ambiente: "PRODUCAO" } });
    expect(nota).toMatchObject({ status: "AUTORIZADA", valorServico: 15000 });
    expect(await fila()).toMatchObject({ estado: "ENVIADA", envioId: "mensagem", notaId: nota.id });
    expect(mocks.focus).toHaveBeenCalledTimes(1);
    expect(mocks.email).toHaveBeenCalledExactlyOnceWith({
      ambiente: "PRODUCAO", ...autorizada, referencia: nota.referencia, destinatario: email,
    });
    expect(await db.recebimento.count()).toBe(1);
    expect(await db.lancamentoCaixa.count()).toBe(1);
  });

  it("após timeout no POST só consulta a referência original, sem reservar outra DPS", async () => {
    await homologar();
    mocks.focus.mockRejectedValueOnce(new Error("timeout"));
    await evento();
    await processarFilaFiscal();
    const e = await fila();
    expect(e.estado).toBe("CONSULTAR");
    const nota = await db.notaFiscalServico.findUniqueOrThrow({ where: { id: e.notaId! } });
    expect(nota.status).toBe("INCERTA");
    expect(mocks.email).not.toHaveBeenCalled();
    await evento("QUITACAO");
    await db.notaFiscalServico.update({ where: { id: nota.id }, data: { consultadoEm: new Date(0) } });
    await db.emissaoAluguel.update({ where: { id: e.id }, data: { proximaEm: new Date(0) } });
    await processarFilaFiscal();
    expect(mocks.focus.mock.calls.map(c => [c[0], c[2]])).toEqual([["EMITIR", nota.referencia], ["CONSULTAR", nota.referencia]]);
    expect(mocks.email).toHaveBeenCalledTimes(1);
    expect(await fila()).toMatchObject({ estado: "ENVIADA", notaId: nota.id });
  });

  it("não envia nota rejeitada nem tenta emitir novamente", async () => {
    await homologar();
    mocks.focus.mockResolvedValueOnce({ status: "REJEITADA" });
    await evento();
    await processarFilaFiscal();
    await evento("QUITACAO");
    expect(await processarFilaFiscal()).toBe(0);
    expect(await fila()).toMatchObject({ estado: "PENDENCIA" });
    expect(mocks.focus).toHaveBeenCalledTimes(1);
    expect(mocks.email).not.toHaveBeenCalled();
  });

  it("bloqueia o envio se o e-mail do tomador mudou depois da emissão", async () => {
    await homologar();
    await evento();
    await processarFilaFiscal(1);
    await db.pessoaEmail.updateMany({ data: { email: "outro@empresa.example" } });
    await processarFilaFiscal();
    expect(await fila()).toMatchObject({ estado: "PENDENCIA" });
    expect(mocks.email).not.toHaveBeenCalled();
  });

  it("não repete o e-mail quando o provedor pode ter aceitado a solicitação", async () => {
    await homologar();
    mocks.email.mockRejectedValueOnce(new Error("timeout"));
    await evento();
    await processarFilaFiscal();
    await evento("QUITACAO");
    expect(await processarFilaFiscal()).toBe(0);
    expect(await fila()).toMatchObject({ estado: "EMAIL_INCERTO" });
    expect(mocks.email).toHaveBeenCalledTimes(1);
    expect(mocks.focus).toHaveBeenCalledTimes(1);
  });

  it("encaminha para análise o envio que ficou sem resposta após queda do worker", async () => {
    await homologar();
    await evento();
    await processarFilaFiscal(1);
    const e = await fila();
    await db.emissaoAluguel.update({ where: { id: e.id }, data: {
      estado: "ENVIANDO", reserva: "processo-interrompido", reservadoEm: new Date(0),
    } });
    await processarFilaFiscal();
    expect(await fila()).toMatchObject({ estado: "EMAIL_INCERTO", reserva: null });
    expect(mocks.email).not.toHaveBeenCalled();
    expect(mocks.focus).toHaveBeenCalledTimes(1);
  });
});
