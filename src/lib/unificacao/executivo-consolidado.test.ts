import { describe, it, expect } from "vitest";
import { consolidarExecutivo, mesPadraoConsolidado } from "./executivo-consolidado";
import { apurarCaixaPeriodo } from "./caixa-periodo";
import { BAIXA_ORIGEM_APOS_BRISA } from "./recebimentos-widesys-locais";
import type { LinhaUnificada } from "./tipos";

const exemplo: LinhaUnificada = {
  chave: "WIDESYS:RECEBER:t", origem: "WIDESYS", dominio: "RECEBER", origemId: "t",
  titulo: "Título de teste", nomeNorm: "", descricao: "", href: null, hash: "", qualidade: "OK", campos: {}, motivos: [],
  competencia: "2026-06", vencimento: "2026-06-12", estado: "ATIVO", origens: ["WIDESYS"], fontes: [], versao: 1,
  candidatos: [], avisos: [], divergencias: [], contabiliza: true, valor: 8000, pago: 6500, aberto: 1500,
};
function linha(dados: Partial<LinhaUnificada>) { return { ...exemplo, ...dados }; }

describe("Executivo consolidado", () => {
  it("recorta os mesmos dias no gráfico, nas obrigações e no caixa, inclusive nas duas pontas", () => {
    const periodo = { de: "2026-11-18", ate: "2026-12-17" };
    const meses = ["2026-11", "2026-12"];
    const linhas = [
      linha({ competencia: "2026-11", vencimento: "2026-11-17" }),
      linha({ competencia: "2026-12", vencimento: "2026-12-18", dominio: "PAGAR" }),
      linha({ competencia: "2026-10", vencimento: periodo.de }),
      linha({ competencia: "2026-11", vencimento: periodo.ate, valor: 250, pago: 250, aberto: 0 }),
      linha({ competencia: "2026-09", vencimento: periodo.ate, dominio: "PAGAR" }),
      linha({ dominio: "MOVIMENTO", natureza: "ENTRADA", data: "2026-11-17", valor: 800 }),
      linha({ dominio: "MOVIMENTO", natureza: "ENTRADA", data: periodo.de, valor: 6500 }),
      linha({ dominio: "MOVIMENTO", natureza: "SAIDA", data: periodo.ate, valor: 6800 }),
      linha({ dominio: "MOVIMENTO", natureza: "SAIDA", data: "2026-12-18", valor: 100 }),
      linha({ dominio: "MOVIMENTO", natureza: "SAIDA", data: periodo.ate, valor: 6800, informativo: true, contabiliza: false }),
      linha({ dominio: "BAIXA_RECEBER", data: periodo.de, valor: 6500, informativo: true, contabiliza: false }),
      linha({ dominio: "BAIXA_PAGAR", data: periodo.ate, valor: 6500, informativo: true, contabiliza: false }),
      linha({ dominio: "BAIXA_PAGAR", data: periodo.ate, motivos: [BAIXA_ORIGEM_APOS_BRISA], contabiliza: false }),
      linha({ dominio: "BAIXA_PAGAR", data: periodo.ate, estado: "AUSENTE", contabiliza: false }),
    ];
    const r = consolidarExecutivo(linhas, meses, meses, periodo.ate, periodo);
    expect(r).toMatchObject({ devido: 8250, recebido: 6750, inadValor: 1500, titulosReceber: 2,
      titulosPagar: 1, despesa: 8000, despesaPaga: 6500, despesaAberta: 1500,
      caixaReceita: 6500, caixaDespesa: 6800, saldoCaixa: -300 });
    expect(r.serie.map(m => [m.devido, m.caixa.saldo])).toEqual([[8000, 6500], [250, -6800]]);
    expect(apurarCaixaPeriodo(linhas, meses[0], periodo, 1000)).toEqual({
      anterior: 1800, entradas: 6500, saidas: 6800, variacao: -300, final: 1500,
      qtdEntradas: 1, qtdSaidas: 1, recebimentos: 6500, pagamentos: 6500, qtdRecebimentos: 1, qtdPagamentos: 1,
    });
    expect(apurarCaixaPeriodo(linhas, meses[1], null, null)).toMatchObject({
      anterior: null, entradas: 0, saidas: 6900, variacao: -6900, final: null,
    });
  });
  it("separa obrigação, pagamento e fluxo de caixa, incluindo os lançamentos manuais novos", () => {
    const linhas = [
      exemplo, linha({ origem: "BRISA", valor: 5300, pago: 5000, aberto: 300 }),
      linha({ estado: "VINCULADO", contabiliza: false }), linha({ estado: "PENDENTE", contabiliza: false }),
      linha({ cancelado: true, contabiliza: false }), linha({ estado: "QUARENTENA", contabiliza: false }),
      linha({ dominio: "BAIXA_RECEBER", valor: 6500, informativo: true, contabiliza: false }),
      linha({ dominio: "PAGAR", valor: 5600, pago: 5600 }),
      linha({ dominio: "MOVIMENTO", natureza: "ENTRADA", data: "2026-06-20", valor: 6500 }),
      linha({ dominio: "MOVIMENTO", natureza: "SAIDA", data: "2026-06-28", valor: 5600 }),
      linha({ dominio: "MOVIMENTO", natureza: "TRANSFERENCIA", informativo: true, contabiliza: false }),
      linha({ dominio: "MOVIMENTO", natureza: "SAIDA", data: "2026-07-01", valor: 900 }),
      linha({ origem: "BRISA", lancamentoManual: true, dominio: "PAGAR", valor: 1200, pago: 1200 }),
      linha({ origem: "BRISA", lancamentoManual: true, dominio: "MOVIMENTO", natureza: "SAIDA", data: "2026-06-29", valor: 1200 }),
      linha({ competencia: "2027-04", valor: 77700, pago: 0, aberto: 77700 }),
    ];
    const r = consolidarExecutivo(linhas, ["2026-06", "2026-07"], ["2026-06"], "2026-06-30");
    expect(r).toMatchObject({ devido: 8000, recebido: 6500, inadQtde: 1, inadValor: 1500, caixaReceita: 6500, caixaDespesa: 6800, saldoCaixa: -300,
      titulosReceber: 1, titulosPagar: 2, despesaPaga: 6800 });
    expect(r.serie.map(m => m.caixa.saldo)).toEqual([-300, -900]);
    expect(r.porEmp).toEqual([{ id: "Sem empreendimento identificado", nome: "Sem empreendimento identificado", recebido: 6500, ticket: 6500 }]);
    expect(r.pendentes[0].diasAtraso).toBe(18);
    expect(mesPadraoConsolidado(linhas, "2026-11-03")).toBe("2026-07");
  });
  it("atribui o recebimento ao empreendimento do imóvel principal, inclusive em vínculo entre fontes", () => {
    const imovel = linha({ chave: "BRISA:IMOVEL:i", dominio: "IMOVEL", fontes: ["BRISA:IMOVEL:i", "WIDESYS:IMOVEL:x"],
      campos: { empreendimento: { rotulo: "Empreendimento", valor: "Residencial de teste" } } });
    const r = consolidarExecutivo([imovel, linha({ imovelChave: "WIDESYS:IMOVEL:x" })], ["2026-06"], ["2026-06"], "2026-11-03");
    expect(r.porEmp[0]).toMatchObject({ nome: "Residencial de teste", recebido: 6500 });
  });
});
