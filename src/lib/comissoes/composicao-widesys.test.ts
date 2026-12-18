import { describe, expect, it } from "vitest";
import { lerComposicao } from "./composicao-widesys";

const base = {
  planoContaRotulo: "Aluguel Edifício A", valorDevido: 100000, juros: null, multa: null, desconto: null,
};
const aluguel = { valor_aluguel_edificio_a: ["1.000,00"] };
const ler = (campos: Record<string, unknown>, dados: Partial<Parameters<typeof lerComposicao>[0]> = {}) =>
  lerComposicao({ ...base, snapshot: JSON.stringify({ entidade: "TITULO_RECEBER", campos }), ...dados });

describe("composição dos recebimentos Widesys", () => {
  it("reconstrói os componentes sem acumular repetições da captura, da baixa ou dos controles", () => {
    const r = ler({
      valor_aluguel_edificio_a: ["1.000,00", "1.000,00", "1000.00"],
      iptu_administrado_1_11: ["R$ 88,69", "88,69"],
      condominio_administrado_1_1: ["75,00"],
      condominio_administrado_1_12: ["150,00"],
      conta_de_agua_administrada_1_12: "80,72", tarifa_bancaria: ["3,00"],
      bonificacao_ate_o_vencimento_1_9: ["-285,00", "-285,00"],
      mora: ["5,00"], juros: "5.00", multa: ["20,00"], multa_juros_ordenar_tabela_por_multa_juros: "25,00",
      valor: ["108,41"], valor_recebido: ["108,41"], valor_pago_ordenar_tabela_por_valor_pago: "108,41",
    }, { valorDevido: 113741, juros: 500, multa: 2000, desconto: 28500 });
    expect(r).toEqual({ aluguel: 100000, iptu: 8869, cond: 22500, outros: 8372, acrescimos: 2500,
      abatimento: 28500, motivo: null, semAluguel: false });
  });

  it("aceita o plano específico de aluguel mesmo quando inclui a palavra consórcio", () => {
    expect(ler({ valor_aluguel_consorcio_x: ["1000"], condominio_administrado: ["12,30"] },
      { planoContaRotulo: "Aluguel Consórcio X", valorDevido: 101230 })).toMatchObject({ motivo: null, semAluguel: false, cond: 1230 });
  });

  it.each(["DL Oficina", "RC Empresa", "RECEB EMPRÉSTIMO OU RESSARCIMENTO", "Acordo Casa Rua 09", "Consórcio X"])(
    "separa o plano não locatício %s apenas sem sinais de aluguel", planoContaRotulo => {
      expect(ler({ valor_recebido: ["1000.00"] }, { planoContaRotulo })).toMatchObject({ motivo: null, semAluguel: true });
      for (const campos of [aluguel, { contrato: "1" }, { iptu_administrado_3_11: ["1,00"] },
        { referencia_lista_1_entidade: ["LOCACAO"] }, { referencia_lista_1_papel_origem: "CONTRATO_LOCACAO" }]) {
        expect(ler(campos, { planoContaRotulo })).toMatchObject({ semAluguel: false, motivo: expect.any(String) });
      }
    });

  it("não estima o aluguel pelo total, por um endereço ou por outro plano", () => {
    const casos = [
      ler({ valor_casa_rua_09: "1.000,00" }, { planoContaRotulo: "Casa Rua 09" }),
      ler({ valor_administracao_de_tarifa_bancaria: "1.000,00" }, { planoContaRotulo: "Aluguel AIRBNB" }),
      ler({ ...aluguel, valor_aluguel_edificio_b: "1.000,00" }),
      ler(aluguel, { planoContaRotulo: "Aluguel Edifício B" }),
      ler({ ...aluguel, plano_conta_ordenar_tabela_por_plano_conta: ["Aluguel Edifício A", "Aluguel Edifício B"] }),
      ler(aluguel, { planoContaRotulo: null }),
      ler({ valor_recebido: "1.000,00" }),
    ];
    for (const r of casos) expect(r).toMatchObject({ semAluguel: false, motivo: expect.any(String) });
  });

  it.each(["{", "null", "{}", '{"campos":[]}', '{"entidade":"TITULO_PAGAR","campos":{}}'])("preserva dúvidas de captura inválida", snapshot => {
    expect(ler({}, { snapshot, planoContaRotulo: "RC Empresa" })).toMatchObject({ semAluguel: false, motivo: expect.any(String) });
  });

  it("exige centavos exatos, sinal e evidência única para cada parcela", () => {
    const casos = [
      ler(aluguel, { valorDevido: 99999 }), ler(aluguel, { valorDevido: null }),
      ler(aluguel, { multa: -100, valorDevido: 99900 }),
      ler({ ...aluguel, multa: ["1,00"] }, { multa: 0 }),
      ler({ ...aluguel, mora: ["1,00"], juros: ["2,00"] }, { valorDevido: 100300 }),
      ler({ ...aluguel, iptu_administrado: ["5,00", "7,00"] }, { valorDevido: 101200 }),
      ler({ ...aluguel, iptu_administrado: ["-5,00"] }, { valorDevido: 99500 }),
      ler({ ...aluguel, bonificacao_ate_o_vencimento_6_9: ["5,00"] }, { valorDevido: 99500 }),
      ler({ ...aluguel, bonificacao_ate_o_vencimento_6_9: ["-5,00"] }, { valorDevido: 99500, desconto: 400 }),
      ler({ ...aluguel, condominio_indefinido: "0,00" }),
    ];
    for (const r of casos) expect(r).toMatchObject({ motivo: expect.any(String), semAluguel: false });
    for (const v of [null, [], {}, [""], ["-1000,00"], ["1.000"], ["1,000"], ["1000.0000"], ["1e3"], ["9999999999999,99"]]) {
      expect(ler({ valor_aluguel_edificio_a: v }).motivo).toBeTruthy();
    }
  });

  it("não atribui abatimento de IPTU ao aluguel nem divide parcela mista por estimativa", () => {
    for (const k of ["bonificacao_ate_o_vencimento_desconto_cobranca_errada_iptu_2025",
      "bonificacao_ate_o_vencimento_desconto_cobranca_errada_de_iptu_ano_2025"]) {
      const r = ler({ ...aluguel, [k]: ["-5,00"] }, { valorDevido: 99500 });
      expect(r.motivo).toContain("IPTU");
    }
    const misto = ler({ ...aluguel, condominio_administrado_iptu_e_condominio_que_nao_foi_cobrado_no_mes_05: ["133,85"] },
      { valorDevido: 113385 });
    expect(misto).toMatchObject({ iptu: 0, cond: 0, outros: 13385, motivo: expect.stringContaining("IPTU") });
  });
});
