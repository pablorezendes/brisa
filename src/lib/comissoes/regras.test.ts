import { PrismaClient } from "@prisma/client";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";
import { consultarTaxas } from "./consulta";
import { consultarPainelRegras, salvarRegras, type AlteracaoTaxa } from "./regras";
import { lerPercentual } from "./percentual";

vi.mock("server-only", () => ({}));

let db: PrismaClient;
let pasta: string;

beforeAll(async () => {
  pasta = mkdtempSync(join(tmpdir(), "brisa-comissoes-"));
  db = new PrismaClient({ datasources: { db: { url: "file:" + join(pasta, "teste.db").replaceAll("\\", "/") } } });
  await criarSchemaSinteticoDespesas(db);
  for (const perfil of ["ADMINISTRADOR", "FINANCEIRO", "CONTABILIDADE"]) {
    await db.usuario.create({ data: { id: perfil, nome: perfil, usuario: perfil, perfil, senhaHash: "teste" } });
  }
  await db.empreendimento.createMany({ data: [
    { id: "A", nome: "Edifício A" }, { id: "B", nome: "Edifício B" }, { id: "C", nome: "Inativo", ativo: false },
  ] });
});

afterAll(async () => {
  await db?.$disconnect();
  if (pasta) {
    for (const arquivo of ["teste.db", "teste.db-journal", "teste.db-wal", "teste.db-shm"]) rmSync(join(pasta, arquivo), { force: true });
    rmdirSync(pasta);
  }
});

async function gravar(mes: string, itens: AlteracaoTaxa[], usuario = "ADMINISTRADOR", versao?: string) {
  const atual = versao ?? (await consultarPainelRegras(db, mes)).versao;
  return db.$transaction(tx => salvarRegras(tx, usuario, mes, atual, itens));
}

describe("regras de comissão", () => {
  it("interpreta percentuais como inteiros em pontos-base e recusa entradas ambíguas", () => {
    expect(["0", "0,01", "1.3", "8,57", "100"].map(lerPercentual)).toEqual([0, 1, 130, 857, 10000]);
    for (const valor of ["", "-1", "0,001", "1e2", "1.000,00", "NaN", "100,01", "%", "8,"]) expect(lerPercentual(valor)).toBeUndefined();
  });

  it("recusa usuário sem permissão, regra repetida, empresa inativa ou taxa inválida sem aplicar parte do lote", async () => {
    const item = { id: "A", percentual: "9" };
    for (const perfil of ["FINANCEIRO", "CONTABILIDADE", "INEXISTENTE"]) {
      expect(await gravar("2026-10", [item], perfil)).toHaveProperty("erro");
    }
    for (const outro of [item, { id: "C", percentual: "5" }, { id: "B", percentual: "150" }]) {
      expect(await gravar("2026-10", [item, outro])).toHaveProperty("erro");
    }
    expect(await db.regraComissao.count()).toBe(0);
    expect(await db.eventoRegraComissao.count()).toBe(0);
  });

  it("preserva isenção, agendamento futuro e padrão variável ao encerrar a exceção", async () => {
    await db.parametroComissao.create({ data: { vigencia: "2026-12", taxaBps: 700 } });
    const painel = await consultarPainelRegras(db, "2026-10");
    expect(painel.linhas.map(l => l.taxaBps)).toEqual([1000, 1000]);
    expect(await gravar("2026-10", [{ id: "A", percentual: "0" }, { id: "B", percentual: "8,25" }])).toEqual({ quantidade: 2 });
    expect(await gravar("2026-10", [{ id: "A", percentual: "9" }], "ADMINISTRADOR", painel.versao)).toHaveProperty("erro");
    await gravar("2027-01", [{ id: "B", percentual: "3" }]);
    await gravar("2026-11", [{ id: "B", percentual: null }]);
    const taxas = await consultarTaxas(db, "2026-09-01", "2027-01-31");
    expect(taxas.filter(t => t.empreendimento === "Edifício A").map(t => t.taxaBps)).toEqual([1000, 0, 0, 0, 0]);
    expect(taxas.filter(t => t.empreendimento === "Edifício B").map(t => t.taxaBps)).toEqual([1000, 825, 1000, 700, 300]);
    expect((await consultarPainelRegras(db, "2026-11")).linhas[1]).toMatchObject({ propria: false, proxima: "2027-01" });
    expect(await db.eventoRegraComissao.count()).toBe(4);
    expect(await gravar("2026-10", [{ id: "B", percentual: "6,50" }])).toEqual({ quantidade: 1 });
    expect(await db.regraComissao.count()).toBe(4);
    expect(await db.eventoRegraComissao.count()).toBe(5);
    expect(await db.lancamentoCaixa.count()).toBe(0);
  });

  it("bloqueia competência que foi fechada enquanto o formulário estava aberto", async () => {
    const { versao } = await consultarPainelRegras(db, "2026-05");
    await db.fechamentoMensal.create({ data: { mesLancamento: "2026-05", comissaoTotal: 1890, detalhe: "[]" } });
    expect(await gravar("2026-05", [{ id: "A", percentual: "4" }], "ADMINISTRADOR", versao)).toHaveProperty("erro");
    expect(await db.regraComissao.count({ where: { vigencia: "2026-05" } })).toBe(0);
    expect((await db.fechamentoMensal.findUniqueOrThrow({ where: { mesLancamento: "2026-05" } })).comissaoTotal).toBe(1890);
  });
});
