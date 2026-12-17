import { expect, it } from "vitest";
import { hrefFinanceiroPeriodo } from "./rota-financeira";

it.each(["/executivo", "/financeiro", "/caixa", "/recebimentos", "/financeiro/contas-a-pagar", "/relatorios"])(
  "preserva os dias e filtros no atalho para %s", base => {
    const datas = { de: "2026-11-18", ate: "2026-12-17", mes: "2026-11" };
    expect(hrefFinanceiroPeriodo(base, datas, { vencidos: "1" }))
      .toBe(base + "?vencidos=1&de=2026-11-18&ate=2026-12-17");
  });
