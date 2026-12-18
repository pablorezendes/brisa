import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ItemHistorico } from "@/lib/comissoes/historico-tipos";
import { HistoricoWidesys } from "./historico";

vi.mock("./actions", () => ({ revisarHistorico: vi.fn() }));

function titulo(id: string, campos: Partial<ItemHistorico> = {}): ItemHistorico {
  return {
    id, legadoId: id, versao: "v1", mes: "2026-08", plano: "Aluguel Centro", imovel: "Sala " + id,
    recebido: 115000, aluguel: 100000, iptu: 5000, cond: 10000, outros: 0, acrescimos: 0, abatimento: 0,
    base: 100000, taxaBps: null, comissao: null, empreendimentoId: null, empreendimento: null,
    estado: "PENDENTE", motivo: "Empreendimento a identificar", manual: false, fechado: false, ...campos,
  };
}

function exibir(...itens: ItemHistorico[]) {
  return renderToStaticMarkup(<HistoricoWidesys itens={itens} empreendimentos={[]} />);
}

describe("Histórico de comissões do Widesys", () => {
  it("exibe de início somente as dúvidas e oferece lote apenas com bases conhecidas e meses abertos", () => {
    const html = exibir(
      titulo("1"), titulo("2"), titulo("3", { base: null }), titulo("4", { fechado: true }),
      titulo("5", { estado: "AUTOMATICO" }), titulo("6", { estado: "REVISADO", manual: true }), titulo("7", { estado: "FORA" }),
    );
    expect(html).toContain("Definir empreendimento para 2 títulos");
    expect(html).toContain("Mês fechado");
    expect(html).toContain("valor-sigilo-real");
    for (const id of [1, 2, 3, 4]) expect(html).toContain("Sala " + id);
    for (const id of [5, 6, 7]) expect(html).not.toContain("Sala " + id);
  });

  it("separa planos e motivos distintos e impede a decisão em lote para recebimentos parciais", () => {
    const html = exibir(
      titulo("1"), titulo("2", { plano: "Aluguel Norte" }), titulo("3", { motivo: "Outro motivo" }),
      titulo("4", { motivo: "Recebimento parcial", base: null }), titulo("5", { motivo: "Recebimento parcial", base: null }),
    );
    expect(html).toContain("Aluguel Norte");
    expect(html).toContain("Recebimento parcial");
    expect(html).not.toContain("Definir empreendimento");
  });

  it("mantém os títulos apurados fora da lista inicial quando não há dúvidas", () => {
    const html = exibir(titulo("1", { estado: "AUTOMATICO" }));
    expect(html).toContain("Nenhum recebimento precisa de conferência");
    expect(html).not.toContain("<table");
  });

  it("limita a ação a 500 títulos por vez e pagina os demais", () => {
    const html = exibir(...Array.from({ length: 510 }, (_, i) => titulo(String(i + 1))));
    expect(html).toContain("para os primeiros 500 títulos");
    expect(html).toContain("Página 1 de 26");
    expect(html).not.toContain("Sala 21");
  });
});
