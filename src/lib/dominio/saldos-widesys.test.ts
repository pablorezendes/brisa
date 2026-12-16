import { describe, expect, it } from "vitest";
import { calcularSaldosWidesys, saldoInicialWidesys } from "./saldos-widesys";
import { interpretarResumoLoteOperacao } from "./auditoria-widesys";

const snapshot = (...valores: string[]) => JSON.stringify({ raw: { controls: valores.map(value => ({
  id: "jform_saldo_inicial", name: "jform[saldo_inicial]", value,
})) } });
const contas = [
  { legadoId: "1", label: "A", snapshot: snapshot("10.00"), status: "STAGING" },
  { legadoId: "2", label: "B", snapshot: snapshot("-2,50"), status: "STAGING" },
];
const mov = (valor: number, dataMovimento: string, contaBancariaLegadoId = "1") => ({
  valor, dataMovimento, contaBancariaLegadoId, statusImportacao: "STAGING",
});
const de = "2026-11-18";
const ate = "2026-12-16";

describe("saldos do Widesys", () => {
  it("distingue saldo zerado de dado ausente, ambíguo ou ilegível", () => {
    expect(saldoInicialWidesys(snapshot("0.00"))).toBe(0);
    expect(saldoInicialWidesys(snapshot("1.230,40"))).toBe(123040);
    for (const bruto of ["{", "{}", snapshot(), snapshot(""), snapshot("0", "5"), snapshot("1.001")]) {
      expect(saldoInicialWidesys(bruto)).toBeNull();
    }
  });

  it("separa o saldo anterior, inclui as duas datas limite e ignora movimentos futuros", () => {
    const movimentos = [mov(500, "2026-11-17"), mov(300, de), mov(-120, ate), mov(120, ate, "2"), mov(900, "2026-12-17")];
    const resultado = calcularSaldosWidesys(contas, movimentos, { quantidadeFonte: 5, somaFonte: 1700 }, de, ate);
    expect(resultado?.consolidado).toEqual({ anterior: 1250, entradas: 420, saidas: 120, quantidade: 3 });
    expect(resultado?.contas[0]).toEqual({ id: "1", nome: "A", anterior: 1500, entradas: 300, saidas: 120, quantidade: 2 });
  });

  it("não exibe um fechamento parcial ou misturado com outra captura", () => {
    const linha = mov(20, de);
    const fonte = { quantidadeFonte: 1, somaFonte: 20 };
    for (const lista of [[], [mov(15, de)], [mov(20, de, "3")], [{ ...linha, dataMovimento: null }],
      [{ ...linha, valor: null }], [{ ...linha, statusImportacao: "QUARENTENA" }]]) {
      expect(calcularSaldosWidesys(contas, lista, fonte, de, ate)).toBeNull();
    }
    expect(calcularSaldosWidesys([{ ...contas[0], snapshot: "{}" }], [linha], fonte, de, ate)).toBeNull();
  });

  it("mostra somente a quantidade e a diferença absoluta entre baixas e movimentos", () => {
    const resumo = (quantidade: number) => interpretarResumoLoteOperacao(JSON.stringify({
      reconciliacao: { MOVIMENTO: { quantidade: 2, divergenciasCaixa: { quantidade, diferencaAbsoluta: 800, conta: "privada" } } },
    })).reconciliacao.MOVIMENTO?.divergenciasCaixa;
    expect(resumo(1)).toEqual({ quantidade: 1, diferencaAbsoluta: 800 });
    expect(resumo(3)).toBeUndefined();
  });
});
