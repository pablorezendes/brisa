import { describe, expect, it } from "vitest";
import { identificarEmpreendimento } from "./empreendimento-widesys";

const ativos = [
  "AIRBNB", "LAURA CENTER", "JCAMARGO", "ED ROBERTA", "ARM DE GODOY", "CASA RUA 9", "NEXTRON",
  "ASSIS CHATEAUBRIANT", "AV MINAS GERAIS", "GALPOES PIO XII", "PIO XII", "BRISA EXTRA",
].map(nome => ({ nome, id: "id-" + nome }));
const imovel = (nome: string, tipo: string | null = null, empreendimentoNome: string | null = null) =>
  ({ nome, tipo, empreendimentoNome });

describe("empreendimento de um recebimento antigo do Widesys", () => {
  it.each([
    ["AIRBNB", "AIRBNB"], ["Laura Center", "LAURA CENTER"], ["J.camargo", "JCAMARGO"],
    ["Edifício Roberta", "ED ROBERTA"], ["Armando de Godoy", "ARM DE GODOY"], ["casa rua 09", "CASA RUA 9"],
    ["Consorcio Nextron Energia Renovavel", "NEXTRON"],
  ])("identifica o projeto único do plano %s", (categoria, nome) => {
    expect(identificarEmpreendimento("Aluguel " + categoria, null, ativos, "- - Aluguel " + categoria).id).toBe("id-" + nome);
  });

  it.each(["&iacute;", "&#237;", "&#xED;"])("normaliza o rótulo HTML do plano do contrato (%s)", acento => {
    const contrato = "- - Aluguel Edif" + acento + "cio&nbsp;Roberta";
    expect(identificarEmpreendimento("Aluguel EDIFÍCIO ROBERTA", null, ativos, contrato).id).toBe("id-ED ROBERTA");
  });

  it.each([
    ["Salas Assis", "Assis - Sala 01", null, "ASSIS CHATEAUBRIANT"],
    ["Salas Assis", "Assis - Sala 02", null, "ASSIS CHATEAUBRIANT"],
    ["estacionamento", "LOJA - MINAS GERAIS", null, "AV MINAS GERAIS"],
    ["PIO XII", "Galpão 1 - PIO XII", "Galpão", "GALPOES PIO XII"],
    ["PIO XII", "Galpão 2 - PIO XII", "Galpão", "GALPOES PIO XII"],
    ...["01", "02", "03", "04"].map((n): [string, string, string, string] =>
      ["PIO XII", "PIO XII - Sala " + n, "Sala Comercial Térrea", "PIO XII"]),
  ])("confirma %s quando o imóvel é %s", (grupo, nome, tipo, alvo) => {
    const plano = "Aluguel " + grupo;
    expect(identificarEmpreendimento(plano, imovel(nome, tipo), ativos, "- - " + plano).id).toBe("id-" + alvo);
  });

  it.each([
    ["Salas Assis", "Assis - Sala 03", ""], ["estacionamento", "Outra loja", ""],
    ["PIO XII", "Galpão 3 - Pio XII", "Galpão"], ["PIO XII", "Galpão 2 - Pio XII", "Sala Comercial Térrea"],
    ["PIO XII", "PIO XII - Sala 04", "Galpão"], ["PIO XII", "PIO XII - Sala 05", "Sala Comercial Térrea"],
    ["PIO XII", "PIO XII - Sala 01", ""], ["PIO XII", "", "Galpão"],
  ])("deixa %s com imóvel desconhecido ou conflitante em revisão", (grupo, nome, tipo) => {
    const resultado = identificarEmpreendimento("Aluguel " + grupo, imovel(nome, tipo), ativos, null);
    expect(resultado.id).toBeNull();
    expect(resultado.motivo).toMatch(/confirme/i);
  });

  it("não adivinha o imóvel por categorias genéricas, pelo nome parecido ou pelo proprietário", () => {
    for (const plano of ["", "Aluguel", "Aluguel PIO XII", "Aluguel Salas Assis", "Aluguel estacionamento",
      "Aluguel A. Camargo", "Renda AIRBNB", "Aluguel Laura Center extra", "Aluguel Laura Center / J.camargo"]) {
      expect(identificarEmpreendimento(plano, null, ativos, null).id).toBeNull();
    }
    expect(identificarEmpreendimento("Aluguel A. Camargo", null, [{id:"a", nome:"A CAMARGO"}], null).id).toBe("a");
  });

  it("rejeita nomes ambíguos e divergências com imóvel ou contrato", () => {
    const plano = "Aluguel J.camargo";
    expect(identificarEmpreendimento(plano, null, [...ativos, {id:"x", nome:"J. CAMARGO"}], null).id).toBeNull();
    expect(identificarEmpreendimento(plano, null, ativos, "- - Aluguel outro").id).toBeNull();
    expect(identificarEmpreendimento(plano, imovel("Sala 03", null, "LAURA CENTER"), ativos, null).id).toBeNull();
    expect(identificarEmpreendimento(plano, imovel("Sala 03", null, "J. CAMARGO"), ativos, "Aluguel").id).toBe("id-JCAMARGO");
    expect(identificarEmpreendimento("Aluguel Pio XII", imovel("Galpão 1 - Pio XII", "Galpão"),
      ativos.filter(e => e.nome !== "GALPOES PIO XII"), null).id).toBeNull();
  });
});
