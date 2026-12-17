import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { ItemFila } from "@/lib/contabilidade/tipos";
import { FilaContabil } from "./fila-contabil";

const primeiro: ItemFila = {
  id: "chave-teste", tipo: "SAIDA", data: "2026-12-01", valor: 4105, categoria: "Locação",
  referencia: "NF-123", centro: "Centro 1", historico: "Exemplo de pagamento", conta: "Financeira 1",
  sugestao: ["2.01", "1.01"], confirmado: false, alterado: false, sugerida: true, grupo: "g1",
};
const props: ComponentProps<typeof FilaContabil> = {
  editavel: true, admin: false, modo: "classificar", empresa: "teste", mes: "2026-12", versao: "v1",
  contas: [{ codigo: "2.01", grupo: "PASSIVO", nome: "Fornecedores", ativa: true }],
  acao: vi.fn(), itens: [primeiro],
};
const tela = (novas: Partial<typeof props>) => renderToStaticMarkup(<FilaContabil {...props} {...novas} />);

describe("fila contábil", () => {
  it("exibe as pendências e alterações, protegendo valores e distinguindo a sugestão de uma classificação", () => {
    const html = tela({ itens: [
      primeiro,
      { ...primeiro, id: "c", historico: "Registro confirmado", confirmado: true },
      { ...primeiro, id: "a", historico: "Registro alterado", alterado: true },
    ] });
    expect(html).toContain("2 de 3 lançamentos");
    expect(html).toContain("Exemplo de pagamento");
    expect(html).toContain("Sugestão");
    expect(html).toContain("2.01 · Fornecedores");
    expect(html).toContain("Registro alterado");
    expect(html).toContain("Origem alterada");
    expect(html).not.toContain("Registro confirmado");
    expect(html.match(/class="sigilo"/g)).toHaveLength(2);
    expect(html).toContain("Selecionar página");
    expect(html).toContain("Centro de custo");
    expect(html).toContain("Conta financeira");
    expect(html).not.toContain("<form");
    expect(props.acao).not.toHaveBeenCalled();
  });

  it("não exibe distribuição a contadores, mesmo se receber itens sem empresa", () => {
    expect(tela({ modo: "distribuir" })).toBe("");
    const html = tela({ modo: "distribuir", admin: true });
    expect(html).toContain("CNPJ sugerido");
    expect(html).toContain("Selecionar página");
    expect(html).not.toContain("2.01 · Fornecedores");
  });

  it("permite filtrar em consulta sem controles de alteração", () => {
    const html = tela({ editavel: false });
    expect(html).toContain("Modo de consulta");
    expect(html).toContain("Histórico ou referência");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("<form");
  });

  it("orienta a localizar itens já classificados e esconde ações em lista vazia", () => {
    const html = tela({ itens: [{ ...primeiro, confirmado: true }] });
    expect(html).toContain("Ver todos");
    expect(html).toContain("Todos os itens desta lista estão classificados");
    expect(html).not.toContain("Selecionar página");
  });

  it.each([500, 501])("pagina 25 por vez e limita a seleção em lote a 500 registros (total de %i)", total => {
    const itens = Array.from({ length: total }, (_, i) => ({ ...primeiro, id: String(i), historico: "Histórico " + i }));
    const html = tela({ itens });
    expect(html).toContain("Página 1 de " + Math.ceil(total / 25));
    expect(html).toContain("Histórico 24");
    expect(html).not.toContain("Histórico 25");
    expect(html.includes("Selecionar os " + total + " resultados")).toBe(total === 500);
  });
});
