import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { cruzarPendencia, verificarBaixas } from "./cruzamento-widesys";
import { lerComposicao } from "./composicao-widesys";

vi.mock("server-only", () => ({}));

const data = "2026-02-01";
const plano = "Aluguel Laura Center";
const titulo = {
  legadoId: "1", pessoaLegadoId: "2", contrapartePapelOrigem: "INQUILINO", contratoLegadoId: "3",
  vencimento: data, pagamento: data, valorPago: 13000, valorDevido: 13000, situacaoNormalizada: "PAGO",
  juros: 0, multa: 0, desconto: 0, planoContaRotulo: plano,
  snapshot: JSON.stringify({ campos: { valor_aluguel_laura_center: ["100,00"],
    condominio_administrado_iptu_e_condominio_que_nao_foi_cobrado_no_mes_05: ["30,00"] } }),
};
const contrato = {
  id: "C", legadoId: "3", plano: "- - " + plano, imovelLegadoId: "4", inicio: "2025-01-01", fim: "2026-12-31",
  valorLocacao: 10000, statusImportacao: "STAGING",
  partes: [{ papel: "INQUILINO", pessoaLegadoId: "2", statusImportacao: "STAGING" }],
};
const imovel = { id: "I", nome: "Laura Center - 101", tipo: "Flat", empreendimentoNome: null };
const ativos = ["LAURA CENTER", "ARM DE GODOY", "GALPOES PIO XII", "PIO XII"].map(nome => ({ nome, id: nome }));
const movimento = { id: "M", legadoId: "11", valor: 13000, dataMovimento: data, planoContaRotulo: "- - " + plano,
  contaBancariaLegadoId: "8", snapshot: JSON.stringify({ campos: { sacado_id: ["2"] } }) };
const baixa = { id: "B", tituloEscopo: "TITULO_RECEBER", tituloLegadoId: "1", escopo: "BAIXA_RECEBER",
  natureza: "RECEBIMENTO", statusImportacao: "STAGING", movimentoLegadoId: "11", contaBancariaLegadoId: "8",
  dataPagamento: data, valor: 13000 };
function avaliar(t: Parameters<typeof cruzarPendencia>[0], c = contrato, i = imovel, bloqueados: string[] = []) {
  return cruzarPendencia(t, lerComposicao(t), "11", new Map([[c.legadoId, c]]), new Map([[c.imovelLegadoId, i]]), ativos, new Set(bloqueados));
}

describe("conferência do pagamento por identidade no Widesys", () => {
  async function conferir(lista = [baixa], m = movimento, bloqueios: string[] = []) {
    const banco = {
      baixaFinanceiraLegado: { findMany: async () => lista },
      movimentoFinanceiroLegado: { findMany: async () => [m] },
    } as unknown as Prisma.TransactionClient;
    return (await verificarBaixas(banco, [titulo], new Set(bloqueios))).get("1");
  }

  it("exige uma baixa e um movimento exclusivo do pagador, conta, data, plano e valor", async () => {
    expect(await conferir()).toBe("11");
    expect(await conferir([baixa, { ...baixa, tituloLegadoId: "outro" }])).toBeUndefined();
    expect(await conferir([{ ...baixa, statusImportacao: "QUARENTENA" }])).toBeUndefined();
    expect(await conferir([baixa], movimento, ["MOVIMENTO_LEGADO:M"])).toBeUndefined();
    for (const alteracao of [{ valor: 13001 }, { dataMovimento: "2026-02-02" }, { contaBancariaLegadoId: "9" },
      { planoContaRotulo: "Outro" }, { snapshot: "{}" }, { snapshot: '{"campos":{"sacado_id":["3"]}}' }]) {
      expect(await conferir([baixa], { ...movimento, ...alteracao })).toBeUndefined();
    }
  });

  it("mantém a parcela conjunta integralmente nos repasses quando o aluguel e o contrato fecham", () => {
    expect(lerComposicao(titulo)).toMatchObject({ outros: 3000, aluguel: 10000 });
    expect(avaliar(titulo)).toMatchObject({ resultado: "ALUGUEL", empreendimentoId: "LAURA CENTER" });
    for (const c of [{ ...contrato, valorLocacao: 9999 }, { ...contrato, partes: [] },
      { ...contrato, fim: "2026-01-31" }, { ...contrato, plano: "Outro" }]) {
      expect(avaliar(titulo, c).resultado).toBeUndefined();
    }
    expect(avaliar(titulo, contrato, imovel, ["IMOVEL_LEGADO:I"]).resultado).toBeUndefined();
    expect(avaliar({ ...titulo, situacaoNormalizada: "PARCIAL", valorPago: 11000 }).resultado).toBeUndefined();
  });

  it("confirma o plano genérico apenas com identificação da sala, título e aluguel compatíveis", () => {
    const t = { ...titulo, planoContaRotulo: "Aluguel Armando de Godoy",
      snapshot: '{"campos":{"valor_aluguel_armando_de_godoy":["100,00"],"iptu_administrado":["30,00"]}}' };
    const c = { ...contrato, plano: "- Loca&ccedil;&atilde;o" };
    const i = { ...imovel, nome: "Armando de Godoi - Sala 03", tipo: "Sala Comercial Térrea" };
    expect(avaliar(t, c, i)).toMatchObject({ resultado: "ALUGUEL", empreendimentoId: "ARM DE GODOY" });
    expect(avaliar(t, c).resultado).toBeUndefined();
    expect(avaliar(t, contrato, i).resultado).toBeUndefined();
  });

  it("reconhece a tarifa integral, sem supor que qualquer avulso seja tarifa ou aluguel", () => {
    const t = { ...titulo, contratoLegadoId: null, planoContaRotulo: "Aluguel Airbnb",
      snapshot: '{"campos":{"valor_administracao_de_tarifa_bancaria":["130,00"],"valor_recebido":["130,00"]}}' };
    expect(avaliar(t).resultado).toBe("TARIFA");
    expect(avaliar({ ...t, valorPago: 12999 }).resultado).not.toBe("TARIFA");
    expect(avaliar({ ...t, snapshot: t.snapshot.replace("130,00", "120,00") }).resultado).not.toBe("TARIFA");
    expect(avaliar({ ...t, snapshot: t.snapshot.replace('{"campos":{', '{"campos":{"valor_extra":["2,00"],') }).resultado).not.toBe("TARIFA");
  });

  it("identifica a unidade de Pio XII sem transformar um avulso em aluguel integral", () => {
    const t = { ...titulo, contratoLegadoId: null, planoContaRotulo: "Aluguel PIO XII", snapshot: '{"campos":{"valor_aluguel_pio_xii":["130,00"]}}' };
    const c = { ...contrato, plano: "- - Aluguel PIO XII" };
    const i = { ...imovel, nome: "Galpão 2 - Pio XII", tipo: "Galpão" };
    expect(avaliar(t, c, i)).toMatchObject({ resultado: "CONFERIR_BASE", empreendimentoId: "GALPOES PIO XII" });
    expect(avaliar(t, c, { ...i, nome: "Pio XII - Sala 01", tipo: "Sala Comercial Térrea" }).empreendimentoId).toBe("PIO XII");
    expect(avaliar(t, { ...c, partes: [] }, i).empreendimentoId).toBeUndefined();
    expect(avaliar(t, { ...c, plano: "Aluguel A. Camargo" }, i).empreendimentoId).toBeUndefined();
  });
});
