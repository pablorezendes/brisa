import { describe, expect, it } from "vitest";
import { apurarFluxo, diasDoMes, janelaFluxo, lerCamposMovimento, type MovimentoFluxo } from "./fluxo";
import { rotuloCompetencias } from "./montar";

const mes = { de: "2026-10-01", ate: "2026-10-31", conta: "a" };
const conta = { id: "a", nome: "Exemplo", base: 100 };
const m = (id: string, data: string, valor: number, hora = "", banco = "a"): MovimentoFluxo =>
  ({id, data, valor, hora, conta:banco, pessoa:null, plano:null, forma:null, documento:null});

describe("Fluxo por data de lançamento", () => {
  it("transporta o fechamento sem somar outras contas e usa a hora antes do ID", () => {
    const movimentos = [
      m("4","2026-10-31",-220), m("1","2026-10-01",1000,"11:27:00"),
      m("2","2026-10-01",-20,"09:00:00"), m("3","2026-09-30",410),
      m("5","2026-11-01",950), m("6","2026-09-01",100000,"","b"), m("7","2026-10-31",100000,"","sem"),
    ];
    const a = apurarFluxo(movimentos,conta,mes);
    expect(a).toMatchObject({ inicial:510, entradas:1000, saidas:240, final:1270, semConta:1 });
    expect(a.linhas.map(l => [l.id,l.saldo])).toEqual([["2",490],["1",1490],["4",1270]]);
    const b = apurarFluxo(movimentos,conta,{...diasDoMes("2026-11"), conta:"a"});
    expect(b.inicial).toBe(a.final);
    expect(b.final).toBe(2220);
  });
  it("não inventa saldo quando não há captura de contas ou visibilidade integral", () => {
    const f = apurarFluxo([m("x","2026-10-31",500)],{...conta,base:null},mes);
    expect(f).toMatchObject({inicial:null,final:null,entradas:500,variacao:500,linhas:[{saldo:null}]});
    expect(apurarFluxo([],conta,mes).final).toBe(100);
  });
  it("respeita datas civis e rejeita mês inválido, intervalos invertidos ou ambíguos", () => {
    const parse = (s:string) => janelaFluxo(new URLSearchParams(s));
    expect(parse("mes=2024-02")?.ate).toBe("2024-02-29");
    for (const s of ["mes=2025-13","de=2026-10-02&ate=2026-10-01","mes=2025-01&ate=2025-01-12","de=2025-02-29&ate=2025-03-02"]) expect(parse(s)).toBeNull();
  });
  it("recupera só campos conhecidos da captura e preserva lacunas entre competências", () => {
    expect(lerCamposMovimento(JSON.stringify({campos:{data_lancamento:["03-11-2026 14:01:20"],
      origem_destino_ordenar_tabela_por_origem_destino:"Loja", forma_de_pagamento_ordenar_tabela_por_forma_de_pagamento:"Pix", extra:"oculto"}})))
      .toEqual({pessoa:"Loja",forma:"Pix",hora:"14:01:20"});
    expect(lerCamposMovimento("{")).toBeNull();
    expect(rotuloCompetencias(["2027-01","2026-12","2026-10","2026-10"])).toBe("OUT/2026, DEZ/2026 a JAN/2027");
  });
});
