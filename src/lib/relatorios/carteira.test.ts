import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient, type Prisma } from "@prisma/client";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { carregarDadosFontesUnificacao, derivarFontesUnificacao } from "../unificacao/fontes";
import { catalogoCarteira } from "./carteira-catalogo";
import { relatorioCarteira } from "./carteira";
import { gerarExcel } from "./excel";
import { gerarPdf } from "./pdf";

vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ get prisma() { return db; } }));
vi.mock("../dominio/periodo", async importar => ({
  ...await importar<typeof import("../dominio/periodo")>(), hojeISO: () => "2026-12-17",
}));

const pasta = mkdtempSync(join(tmpdir(), "brisa-relatorios-carteira-"));
const db = new PrismaClient({ datasourceUrl: "file:" + join(pasta, "isolado.db") });
const janela = { de: "2026-12-01", ate: "2026-12-31", conta: "todas" };
const ler = (id: string) => relatorioCarteira(id, janela);
const snapshot = { snapshot: "{}", snapshotHash: "exemplo" };
const importado = { ...snapshot, capturadoEm: new Date("2026-12-16T18:30:00Z") };

async function popular(db: Prisma.TransactionClient) {
  const excluir = (tipo: string, origemId: string) => db.recursoGovernado.create({
    data: { tipo, origemId, status: "EXCLUIDO", autorId: "autor", motivo: "teste" },
  });
  await db.empreendimento.create({ data: { id: "ed", nome: "Edifício" } });
  await db.unidade.createMany({ data: ["apto", "livre", "removida", "espelho"].map(id => ({
    id, identificacao: "Unidade " + id, empreendimentoId: "ed",
  })) });
  await excluir("UNIDADE", "removida");
  await db.pessoa.createMany({ data: [
    { ...snapshot, id: "p1", legadoId: "1", nome: "Pessoa", nomeNorm: "PESSOA" },
    { ...snapshot, id: "p2", legadoId: "2", nome: "Prestador", nomeNorm: "PRESTADOR", origem: "BRISA" },
    { ...snapshot, id: "p3", legadoId: "3", nome: "Inativo", nomeNorm: "INATIVO", ativo: false },
  ] });
  await db.pessoaPapel.createMany({ data: [
    { ...snapshot, pessoaId: "p1", legadoId: "1", papel: "INQUILINO" },
    { ...snapshot, pessoaId: "p2", legadoId: "2", papel: "FORNECEDOR", origem: "BRISA" },
  ] });
  await db.locatario.create({ data: {
    id: "loc", pessoaId: "p1", nome: "Inquilino", nomeNorm: "INQUILINO",
    cpfCnpj: "00000000000", email: "sigilo@example.test",
  } });
  await db.imovelLegado.create({ data: {
    ...snapshot, id: "im", legadoId: "10", nome: "Sala", empreendimentoNome: "Torre",
  } });
  await db.imovelProprietarioLegado.create({ data: {
    ...snapshot, imovelId: "im", pessoaId: "p1", proprietarioLegadoId: "1", legadoId: "11", principal: true,
  } });
  await db.contrato.createMany({ data: [
    { id: "a", unidadeId: "apto", locatarioId: "loc", mesReajuste: 12, valorBase: 10001, inicio: "2025-12-01" },
    { id: "b", unidadeId: "apto", locatarioId: "loc", valorBase: 10002, fim: "2026-12-17" },
    { id: "c", unidadeId: "livre", valorBase: 88888 },
    { id: "d", unidadeId: "removida", valorBase: 88888, locatarioId: "loc" },
    { id: "e", unidadeId: "livre", valorBase: 88888, locatarioId: "loc", status: "encerrado" },
    { id: "f", unidadeId: "livre", valorBase: 88888, locatarioId: "loc" },
  ] });
  await excluir("CONTRATO", "f");
  await db.contratoLegado.createMany({ data: ["STAGING", "AUSENTE_NA_FONTE", "QUARENTENA"].map(status => ({
    ...importado, id: status, legadoId: status, ultimoItemId: status, statusImportacao: status,
    numeroContrato: "22", imovelLegadoId: "10", valorLocacao: 20003, valorAdministracao: 992299,
    situacaoOrigem: "Vigente", fim: "2026-12-31", proximoReajuste: "2026-12-19",
  })) });
  await db.contratoParteLegado.create({ data: {
    ...importado, legadoId: "p", ultimoItemId: "p", contratoId: "STAGING", contratoLegadoId: "STAGING",
    pessoaLegadoId: "1", papel: "INQUILINO",
  } });
  // Mesmas assinaturas da importação. O papel da pessoa vem do vínculo, sem
  // criar um segundo inquilino no relatório.
  const fontes = await derivarFontesUnificacao(await carregarDadosFontesUnificacao(db, undefined, false), false);
  const vinculos = new Map([["WIDESYS:PESSOA:p1", "BRISA:PESSOA:loc"], ["BRISA:IMOVEL:espelho", "WIDESYS:IMOVEL:im"]]);
  for (const f of fontes.filter(f => f.qualidade === "OK" && ["PESSOA", "IMOVEL", "CONTRATO"].includes(f.dominio))) {
    const principal = fontes.find(p => p.chave === vinculos.get(f.chave));
    await db.unificacaoRegistro.create({ data: {
      chave: f.chave, origem: f.origem, dominio: f.dominio, origemId: f.origemId, hashFonte: f.hash,
      status: principal ? "VINCULADO" : "ATIVO", destinoChave: principal?.chave,
      hashDestino: principal?.hash, decisao: "MANUAL",
    } });
  }

  await db.unidadeTemporada.create({ data: { id: "t", codigo: "101" } });
  const base = { competencia: "2026-12", unidadeTemporadaId: "t" };
  await db.limpeza.create({ data: { ...base, quantidade: 2, valorUnitario: 5000, extraPdl: 123 } });
  await db.despesaTemporada.create({ data: { competencia: "2026-12", tipo: "EXTRA", valor: 876 } });
  await db.recebimentoTemporada.createMany({ data: [
    { ...base, plataforma: "Airbnb", valor: 23000, hospede: "Hóspede privado" },
    { ...base, plataforma: " AIRBNB ", valor: 2000 },
    { ...base, id: "removido", plataforma: "Outro", valor: 99999 },
    { ...base, competencia: "2027-01", valor: 99999 },
  ] });
  await excluir("TEMPORADA_RECEBIMENTO", "removido");
}

beforeAll(async () => {
  await criarSchemaSinteticoDespesas(db);
  await db.$transaction(popular, { timeout: 60_000 });
}, 90_000);

afterAll(async () => {
  await db.$disconnect();
  rmSync(pasta, { recursive: true, force: true });
});

describe("Relatórios de carteira e temporada", () => {
  it("exporta todos os modelos em PDF e Excel com filtros, tipos e linhas sem dados sensíveis", async () => {
    const logo = readFileSync("public/tescod.png");
    expect(new Set(catalogoCarteira.map(m => m.id)).size).toBe(catalogoCarteira.length);
    for (const m of catalogoCarteira) {
      expect(m.permissoes).toContain(m.grupo === "Temporada" ? "temporada.ver" : "cadastros.sensiveis");
      const r = await ler(m.id);
      expect(r.titulo).toBe(m.titulo);
      expect(r.resumo.length).toBeGreaterThanOrEqual(3);
      expect(r.linhas.length, m.id).toBeGreaterThan(0);
      expect(r.linhas.every(l => l.celulas.length === r.colunas.length)).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(/sigilo@|00000000000|Hóspede privado|992299|Inativo|88888|99999|espelho/);
      const pdf = await PDFDocument.load(await gerarPdf(r, logo));
      expect(pdf.getTitle()).toContain(m.titulo);
      const arquivo = new ExcelJS.Workbook();
      await arquivo.xlsx.load((await gerarExcel(r, logo)).buffer);
      const aba = arquivo.worksheets[0];
      expect(aba.autoFilter).toBeTruthy();
      r.colunas.forEach((c, i) => {
        if (c.subtotal === false) expect(aba.getCell(6, i + 1).formula).toBeFalsy();
      });
      if (m.id === "temporada-mensal") {
        expect(aba.getCell("A8").value).toEqual(new Date("2026-12-01T00:00:00Z"));
        expect(aba.getCell("F8").value).toBe(140.01);
      }
    }
  }, 90_000);

  it("preserva o vínculo real entre inquilino e Widesys e lista o fornecedor manual", async () => {
    expect((await ler("inquilinos")).linhas.map(l => l.celulas[0])).toEqual(["Inquilino"]);
    expect((await ler("proprietarios-imoveis")).linhas[0].celulas).toEqual(["Inquilino", "Torre", "Sala", "Sim"]);
    expect((await ler("cadastros-incompletos")).linhas.map(l => l.celulas[0])).toEqual(["Prestador"]);
  });

  it("conta cada imóvel uma vez e exclui registros desativados ou ausentes", async () => {
    expect((await ler("ocupacao-empreendimento")).resumo.map(r => r.valor)).toEqual([3, 2, 1, 66.67]);
    expect((await ler("imoveis-sem-contrato")).linhas[0].celulas[1]).toBe("Unidade livre");
    expect((await ler("contratos-vigentes")).resumo.map(r => r.valor)).toEqual([3, 40006, 0, 1]);
  });

  it("inclui as duas pontas do período e separa a previsão anual da data exata", async () => {
    const fim = await relatorioCarteira("contratos-vencimentos", { ...janela, de: "2026-12-17" });
    expect(fim.linhas.map(l => l.celulas[5])).toEqual(["2026-12-17", "2026-12-31"]);
    const reajustes = await ler("contratos-reajustes");
    expect(reajustes.linhas.map(l => l.celulas[1])).toEqual([null, "2026-12-19"]);
    const vazio = await relatorioCarteira("contratos-vencimentos", { ...janela, ate: "2026-12-16" });
    expect(vazio.linhas).toEqual([]);
    expect(vazio.resumo[0].valor).toBe(0);
  });

  it("reconcilia os totais de temporada sem duplicar limpezas ou omitir gastos sem unidade", async () => {
    for (const id of ["temporada-mensal", "temporada-unidades"]) {
      const r = await ler(id);
      expect(r.resumo.map(i => i.valor)).toEqual([25000, 10999, 14001]);
      expect(r.linhas.reduce((s, l) => s + Number(l.celulas[5]), 0)).toBe(14001);
    }
    expect((await ler("temporada-despesas")).resumo[2].valor).toBe(10999);
    expect((await ler("temporada-plataformas")).linhas[0].celulas).toEqual(["AIRBNB", 2, 12500, 25000, 100]);
  });
});
