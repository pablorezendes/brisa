import { describe, expect, it, vi } from "vitest";
import { codigoMunicipio } from "./municipios";
import tabela from "./municipios-ibge.json";

describe("municípios do IBGE sem consultas externas", () => {
  it.each([
    [" Goiânia ", " go ", "5208707"], ["GOIANIA", "GO", "5208707"], ["Goia\u0302nia", "GO", "5208707"],
    [" São   João\tdel Rei ", "mg", "3162500"], ["SAO PAULO", "SP", "3550308"],
    ["Goiás", "GO", "5208905"], ["Pau d’Arco", "TO", "1716307"], ["Xique - Xique", "ba", "2933604"],
    ["Santa Luzia", "MG", "3157807"], ["Santa Luzia", "MA", "2110005"], ["Brasília", "DF", "5300108"],
    ["Boa Esperança do Norte", "MT", "5101837"],
  ])("resolve %s em %s", (cidade, uf, codigo) => {
    expect(codigoMunicipio(cidade, uf)).toBe(codigo);
  });

  it.each([
    ["", ""], [" ", "GO"], ["Santa Luzia", ""], ["Goiânia", "Goiás"], ["Goiânia", "DF"],
    ["Goiânia", "XX"], ["Goian", "GO"], ["5208707", "GO"], ["Goiânia/GO", "GO"], ["Goiânia", "G O"],
  ])("recusa cidade ou UF sem prova exata (%s, %s)", (cidade, uf) => {
    expect(codigoMunicipio(cidade, uf)).toBeNull();
  });

  it("mantém todos os códigos da captura oficial únicos e consultáveis", () => {
    const unicos = new Set<string>();
    expect(Object.keys(tabela.porUF)).toHaveLength(27);
    for (const [uf, linhas] of Object.entries(tabela.porUF)) {
      for (const linha of linhas) {
        const codigo = linha.slice(0, 7);
        if (codigoMunicipio(linha.slice(8), uf) !== codigo) throw new Error("Divergência na tabela de " + uf + " para " + linha);
        unicos.add(codigo);
      }
    }
    expect(unicos.size).toBe(5571);
  });

  it("não escolhe entre dois códigos da mesma UF com nomes normalizados iguais", async () => {
    vi.resetModules();
    vi.doMock("./municipios-ibge.json", () => ({ default: { porUF: { GO: ["5200001 Cidade", "5200002 Cidáde"] } } }));
    try {
      const { codigoMunicipio: consultar } = await import("./municipios");
      expect(consultar("Cidade", "GO")).toBeNull();
    } finally {
      vi.doUnmock("./municipios-ibge.json");
      vi.resetModules();
    }
  });
});
