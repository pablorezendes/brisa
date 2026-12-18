import { describe, expect, it } from "vitest";
import { exibir, montarRoteiro, mover } from "./roteiro";
import type { Indicador } from "./tipos";

function indicador(id: string, vazio = false): Indicador {
  return {
    id, titulo: id, grupo: "Caixa", criterio: "", periodo: "2026-12", vazio,
    formatos: ["colunas", "tabela"], unidade: "brl", series: ["Valor"], destaques: [],
    pontos: vazio ? [] : [{ nome: "Dezembro", valores: [123456] }],
  };
}

describe("roteiro dos indicadores", () => {
  const lista = [indicador("saldo"), indicador("pagamentos"), indicador("atrasos", true), indicador("fluxo")];

  it("começa pelos destaques disponíveis, na ordem da reunião, sem slides vazios", () => {
    expect(montarRoteiro(lista)).toEqual({ ids: ["fluxo", "pagamentos"], formatos: {}, tema: "noite" });
  });

  it("permite escolher o período mesmo quando nenhum indicador tem dados", () => {
    expect(montarRoteiro([indicador("fluxo", true)]).ids).toEqual(["fluxo"]);
    expect(montarRoteiro([indicador("saldo")]).ids).toEqual(["saldo"]);
    expect(montarRoteiro([]).ids).toEqual([]);
  });

  it("recupera ordem, tema e formatos compatíveis sem repetir slides ou reabrir dados sem acesso", () => {
    const salvo = JSON.stringify({
      ids: ["pagamentos", "ocupacao", "fluxo", "pagamentos"], tema: "dia",
      formatos: { pagamentos: "tabela", ocupacao: "rosca", fluxo: "linhas" },
    });
    expect(montarRoteiro(lista, salvo)).toEqual({
      ids: ["pagamentos", "fluxo"], formatos: { pagamentos: "tabela" }, tema: "dia",
    });
  });

  it("mantém um slide escolhido explicitamente mesmo se o novo período não tiver dados", () => {
    const salvo = JSON.stringify({ ids: ["atrasos"], tema: "inválido" });
    expect(montarRoteiro(lista, salvo)).toEqual({ ids: ["atrasos"], formatos: {}, tema: "noite" });
  });

  it("volta ao roteiro sugerido se o conteúdo local estiver ilegível ou sem slides permitidos", () => {
    for (const salvo of ["{", "null", "{}", '{"ids":[]}', '{"ids":["ocupacao"]}']) {
      expect(montarRoteiro(lista, salvo)).toEqual(montarRoteiro(lista));
    }
  });

  it("move slides nas duas direções sem modificar a lista original e ignora destinos inválidos", () => {
    const ids = ["fluxo", "pagamentos", "saldo"];
    const novo = mover(ids, 0, 2);
    expect(novo).toEqual(["pagamentos", "saldo", "fluxo"]);
    expect(ids).toEqual(["fluxo", "pagamentos", "saldo"]);
    expect(mover(novo, 2, 0)).toEqual(ids);
    expect(mover(ids, -1, 1)).toEqual(ids);
    expect(mover(ids, 1, ids.length)).toEqual(ids);
  });
});

describe("valores exibidos nos slides", () => {
  it("converte centavos em reais e formata percentuais e quantidades no padrão brasileiro", () => {
    expect(exibir(123456, "brl")).toMatch(/^R\$\s1\.234,56$/);
    expect(exibir(-1, "brl")).toMatch(/^-R\$\s0,01$/);
    expect(exibir(81.25, "percentual")).toBe("81,3%");
    expect(exibir(100, "percentual")).toBe("100,0%");
    expect(exibir(1234, "numero")).toBe("1.234");
  });

  it("diferencia ausência de informação de um saldo zero", () => {
    expect(exibir(null, "brl")).toBe("—");
    expect(exibir(null, "percentual")).toBe("—");
    expect(exibir(0, "brl")).toMatch(/^R\$\s0,00$/);
  });
});
