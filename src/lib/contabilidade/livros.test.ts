import { describe, expect, it } from "vitest";
import { livros, type Tabela } from "./livros";
import type { Conta, Partida } from "./tipos";

const contas: Conta[] = [
  { codigo: "1.01", nome: "Banco", grupo: "ATIVO", ativa: true },
  { codigo: "1.02", nome: "Clientes", grupo: "ATIVO", ativa: true },
  { codigo: "2", nome: "Fornecedores", grupo: "PASSIVO", ativa: true },
  { codigo: "3", nome: "Capital", grupo: "PL", ativa: false },
  { codigo: "4", nome: "Serviços", grupo: "RECEITA", ativa: true },
  { codigo: "5", nome: "Manutenção", grupo: "DESPESA", ativa: true },
];

function partida(chave: string, data: string, debito: string, credito: string, valor: number): Partida {
  return { chave, data, debito, credito, valor, referencia: chave, origem: "Brisa", centro: "Sede", historico: chave };
}
const mes = "2026-11";
const carga = [
  partida("capital", "2026-10-01", "1.01", "3", 1000),
  partida("fatura", "2026-10-20", "1.02", "4", 100),
  partida("recebimento parcial", "2026-11-04", "1.01", "1.02", 80),
  partida("despesa", "2026-11-05", "5", "2", 30),
  partida("pagamento parcial", "2026-11-09", "2", "1.01", 10),
  partida("venda", "2026-11-15", "1.02", "4", 40),
  partida("estorno parcial", "2026-11-26", "4", "1.02", 5),
  partida("futura", "2026-12-01", "1.02", "4", 9999),
];
const totais = (t: Tabela) => t.resumo.map(r => r.valor);

describe("livros por competência", () => {
  it("ordena o diário, soma uma vez e apura o resultado sem repetir recebimentos nem pagamentos", () => {
    const entradas = carga.slice().reverse();
    const l = livros(entradas, contas, mes);
    expect(entradas[0].chave).toBe("futura");
    expect(l.diario.linhas.map(l => l.celulas[2])).toEqual(carga.slice(2, 7).map(p => p.chave));
    expect(totais(l.diario)).toEqual([165, 165]);
    expect(totais(l.dre)).toEqual([35, 30, 5]);
    expect(l.dre.linhas.map(l => l.celulas.at(-1))).toEqual([35, -30]);
    expect(totais(l.razao)).toEqual([165, 165]);
    expect(totais(l.balancete)).toEqual([165, 165, 1155, 1155]);
    expect(totais(l.balanco)).toEqual([1125, 20, 1105, 0]);
    expect(l.balanco.linhas.at(-1)?.celulas.at(-1)).toBe(105);
    expect(l.balancete.linhas.find(l => l.celulas[0] === "3")?.celulas.slice(3)).toEqual([1000, "C", 0, 0, 1000, "C"]);
  });

  it("o filtro do razão mostra a abertura e o saldo a cada partida sem alterar os outros relatórios", () => {
    const { razao, balancete } = livros(carga, contas, mes, "1.01");
    expect(razao.linhas.map(l => l.celulas.slice(6))).toEqual([
      [null, null, 1000, "D"], [80, null, 1080, "D"], [null, 10, 1070, "D"],
    ]);
    expect(totais(razao)).toEqual([80, 10]);
    expect(totais(balancete)).toEqual([165, 165, 1155, 1155]);
    expect(livros(carga, contas, mes, "3").razao.linhas).toHaveLength(1);
  });

  it("saldo invertido é credor na conta de ativo e o prejuízo reduz o patrimônio líquido", () => {
    const l = livros([partida("tarifa", "2026-11-08", "5", "1.01", 1009)], contas, mes);
    expect(l.balancete.linhas[0].celulas.slice(-2)).toEqual([1009, "C"]);
    expect(l.razao.linhas[1].celulas.slice(-2)).toEqual([1009, "C"]);
    expect(totais(l.balanco)).toEqual([-1009, 0, -1009, 0]);
    expect(totais(l.dre)).toEqual([0, 1009, -1009]);
  });

  it("não duplica no PL resultado já transferido, mesmo após a virada do ano", () => {
    const l = livros([
      ...carga.slice(0, 2),
      partida("apuração", "2026-12-31", "4", "3", 100),
    ], contas, "2027-01");
    expect(l.diario.linhas).toHaveLength(0);
    expect(l.dre.linhas).toHaveLength(0);
    expect(totais(l.dre)).toEqual([0, 0, 0]);
    expect(l.balanco.linhas.some(l => l.celulas[1] === null)).toBe(false);
    expect(totais(l.balanco)).toEqual([1100, 0, 1100, 0]);
  });

  it("impede distorções por datas, contas, valores e identificadores inválidos", () => {
    expect(() => livros(carga, contas, "2026-13")).toThrow(/Competência/);
    expect(() => livros(carga, contas, mes, "6")).toThrow(/razão/);
    expect(() => livros(carga, [...contas, contas[0]], mes)).toThrow(/Plano/);
    expect(() => livros([...carga, carga[2]], contas, mes)).toThrow(/repetida/);
    for (const parcial of [
      { debito: "6" }, { credito: "1.01" }, { valor: 0 }, { valor: -1 }, { valor: 0.01 }, { data: "2026-11-31" },
    ]) expect(() => livros([{ ...carga[0], ...parcial }], contas, mes)).toThrow();
    expect(() => livros([...carga, partida("alto", "2026-11-02", "1.01", "3", Number.MAX_SAFE_INTEGER)], contas, mes))
      .toThrow(/centavos/);
  });
});
