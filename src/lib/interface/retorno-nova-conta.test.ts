import { describe, expect, it } from "vitest";
import type { PoliticaAcesso } from "@/lib/acesso/politica";
import { aposSalvarConta, voltarParaContas } from "./retorno-nova-conta";

const acesso: PoliticaAcesso = {
  usuarioId: "teste", ativo: true, perfil: "ADMINISTRADOR", permissoes: ["unificacao.ver", "cadastros.sensiveis"], global: true, regras: [],
};
const receber = "/recebimentos";
const pagar = "/financeiro/contas-a-pagar";

describe("navegação de nova conta", () => {
  it("volta apenas para a lista de origem e preserva filtros sem reabrir outro lançamento", () => {
    expect(voltarParaContas(pagar, pagar + "?mes=2026-12&registro=BRISA:PAGAR:id&painel=excluir")).toBe(pagar + "?mes=2026-12");
    const listaAlternativa = "/financeiro/contas-a-receber?q=teste";
    expect(voltarParaContas(receber, listaAlternativa)).toBe(listaAlternativa);
    expect(voltarParaContas(pagar, listaAlternativa)).toBe(pagar);
    for (const destino of [receber, "//externo.test", "https://externo.test", [pagar], pagar + "?q=%0A", pagar + "?mes=2026-12&mes=2027-02"]) {
      expect(voltarParaContas(pagar, destino)).toBe(pagar);
    }
  });

  it("abre os detalhes somente com as permissões necessárias e carteira irrestrita", () => {
    const voltar = (politica: PoliticaAcesso) => aposSalvarConta(receber, politica, "2026-12", "BRISA:RECEBER:id", "Salvo");
    expect(voltar(acesso)).toBe("/recebimentos?mes=2026-12&registro=BRISA%3ARECEBER%3Aid&painel=detalhe&ok=Salvo");
    expect(voltar({ ...acesso, permissoes: ["unificacao.ver"] })).toBe(receber + "?mes=2026-12&ok=Salvo");
    expect(voltar({ ...acesso, permissoes: ["cadastros.sensiveis"] })).toBe(receber + "?mes=2026-12&ok=Salvo");
    expect(voltar({ ...acesso, global: false })).toBe(receber + "?mes=2026-12&ok=Salvo");
  });
});
