import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { montarPolitica, type DadosPolitica } from "@/lib/acesso/politica";
import type { FiltrosUnificacao, ListaUnificada } from "@/lib/unificacao/tipos";

const mocks = vi.hoisted(() => ({ acesso: vi.fn(), pagina: vi.fn(), listar: vi.fn(), mes: vi.fn(), operacao: vi.fn(), caixa: vi.fn() }));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso, exigirPaginaAcesso: mocks.pagina }));
vi.mock("@/lib/consultas/unificacao", () => ({ listarUnificados: mocks.listar, filtrarOperacaoVisivel: (op: unknown) => op }));
vi.mock("@/lib/consultas/operacao-na-requisicao", () => ({ operacaoNaRequisicao: mocks.operacao }));
vi.mock("@/lib/unificacao/executivo-consolidado", () => ({ mesPadraoConsolidado: mocks.mes }));
vi.mock("@/components/resumo-caixa", () => ({ ResumoCaixa: mocks.caixa }));

import PaginaFinanceiro from "./page";

const politica = (ajustes: Partial<DadosPolitica> = {}) => montarPolitica({
  id: "usuario", perfil: "FINANCEIRO", ativo: true, acessoGlobal: true,
  permissoesExtras: "[]", permissoesNegadas: "[]", regrasAcesso: [], ...ajustes,
});

const resumo: ListaUnificada["resumo"] = {
  ativos: 2, pendentes: 3, vinculados: 1, quarentena: 0,
  devido: 50000, pago: 12500, aberto: 37500,
  devidoPendente: 999999, pagoPendente: 0, abertoPendente: 999999,
  entradas: 80000, saidas: 10000, vencidos: 0, valorVencido: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.acesso.mockResolvedValue(politica({ perfil: "ADMINISTRADOR" }));
  mocks.mes.mockReturnValue("2026-09");
  mocks.operacao.mockResolvedValue({ linhas: [], fontes: [], decisoes: [] });
  mocks.caixa.mockReturnValue(<section>Caixa compartilhado</section>);
  mocks.listar.mockImplementation(async ({ dominio, situacao }: FiltrosUnificacao) => ({
    resumo: {
      ...resumo,
      ativos: situacao === "aberto" ? 1 : 25,
      devido: situacao === "aberto" ? 41000 : resumo.devido,
      pago: dominio === "PAGAR" ? 28000 : resumo.pago,
      aberto: dominio === "PAGAR" ? 22000 : resumo.aberto,
    },
  }));
});

describe("resumo financeiro", () => {
  it("mantém a competência e os valores aceitos sem somar pendências ou duplicar a base de locação", async () => {
    const html = renderToStaticMarkup(await PaginaFinanceiro({ searchParams: Promise.resolve({ mes: "2026-10" }) }));
    expect(mocks.pagina).toHaveBeenCalledWith("/financeiro");
    expect(mocks.listar).toHaveBeenCalledTimes(4);
    for (const dominio of ["RECEBER", "PAGAR"]) {
      expect(mocks.listar).toHaveBeenCalledWith({ dominio, mes: "2026-10", porPagina: 1 });
      expect(mocks.listar).toHaveBeenCalledWith({ dominio, mes: "2026-10", porPagina: 1, situacao: "aberto" });
    }
    expect(mocks.mes).not.toHaveBeenCalled();
    expect(mocks.caixa.mock.calls[0][0]).toEqual({ mes: "2026-10", periodo: null });
    expect(html.match(/class="kpi-valor /g)).toHaveLength(2);
    expect(html).toContain("375,00");
    expect(html).toContain("220,00");
    expect(html).toContain("500,00");
    expect(html).toContain("125,00");
    expect(html).toContain("280,00");
    expect(html).not.toContain("410,00");
    expect(html.match(/1 conta em aberto/g)).toHaveLength(2);
    expect(html).not.toContain("25 contas em aberto");
    expect(html).not.toContain("700,00");
    expect(html).toContain("Caixa compartilhado");
    expect(html).not.toContain("9.999,99");
    expect(html).toContain("valor-sigilo-real");
    expect(html).toContain("Nova conta a receber");
    expect(html).toContain("Nova conta a pagar");
    expect(html).toContain("Dar baixa");
    expect(html).toContain("Novo movimento");
    expect(html).not.toContain('href="/financeiro/dados"');
    expect(html).not.toContain("Dados do Widesys");
    expect(html).not.toContain("Planilhas importadas");
    expect(html).not.toContain("Confirme a decisão");
    expect(html).toContain('href="/recebimentos?mes=2026-10"');
    expect(html).toContain('href="/financeiro/contas-a-pagar?mes=2026-10"');
    expect(html).toContain('href="/caixa?mes=2026-10"');
    expect(html).toContain('href="/executivo?mes=2026-10"');
    expect(html).toContain('href="/contabilidade?mes=2026-10"');
    expect(html).toContain('href="/recebimentos?mes=2026-10&amp;vencidos=1"');
    expect(html).toContain('href="/financeiro?mes=2026-09"');
    expect(html).toContain('href="/financeiro?mes=2026-11"');
    expect(html).not.toContain("Livro-caixa original");
    expect(html).not.toContain("Taxa de recebimento");
    expect(html).not.toContain("Comissões");
    expect(html).toMatch(/<details class="[^"]+">/);
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
  });

  it("conserva o intervalo exato de vencimentos e lançamentos na consulta, na baixa e no Executivo", async () => {
    const de = "2026-11-18", ate = "2026-12-17";
    const html = renderToStaticMarkup(await PaginaFinanceiro({ searchParams: Promise.resolve({ mes: "2026-10", de, ate }) }));
    expect(mocks.listar).toHaveBeenCalledTimes(4);
    for (const dominio of ["RECEBER", "PAGAR"]) {
      expect(mocks.listar).toHaveBeenCalledWith({ dominio, de, ate, porPagina: 1 });
      expect(mocks.listar).toHaveBeenCalledWith({ dominio, de, ate, porPagina: 1, situacao: "aberto" });
    }
    expect(mocks.mes).not.toHaveBeenCalled();
    expect(mocks.caixa).toHaveBeenCalledOnce();
    expect(mocks.caixa.mock.calls[0][0].periodo).toMatchObject({ de, ate });
    expect(html).toContain("Títulos por vencimento");
    expect(html).not.toContain("· 2 meses");
    expect(html).toContain("18/11/2026 a 17/12/2026");
    for (const base of ["/recebimentos", "/financeiro/contas-a-pagar", "/caixa", "/executivo"]) {
      expect(html).toContain(`href="${base}?de=${de}&amp;ate=${ate}"`);
    }
    for (const base of ["/recebimentos", "/financeiro/contas-a-pagar"]) {
      expect(html).toContain(`href="${base}?de=${de}&amp;ate=${ate}&amp;situacao=aberto"`);
      expect(html).toContain(`href="${base}?de=${de}&amp;ate=${ate}&amp;vencidos=1"`);
      expect(html).toContain(encodeURIComponent(`${base}?de=${de}&ate=${ate}`));
    }
  });

  it("normaliza datas invertidas e respeita o bloqueio de acesso ao Executivo", async () => {
    mocks.acesso.mockResolvedValue(politica({ permissoesExtras: '["cadastros.sensiveis"]', permissoesNegadas: '["painel.ver"]' }));
    const html = renderToStaticMarkup(await PaginaFinanceiro({ searchParams: Promise.resolve({ de: "2026-12-17", ate: "2026-11-18" }) }));
    expect(html).not.toContain('href="/executivo');
    expect(html).toContain('href="/recebimentos?de=2026-11-18&amp;ate=2026-12-17"');
    expect(mocks.caixa.mock.calls[0][0].periodo).toMatchObject({ de: "2026-11-18", ate: "2026-12-17" });
  });

  it("não consulta a consolidação nem oferece conferência sem acesso a dados sensíveis", async () => {
    mocks.acesso.mockResolvedValue(politica());
    const html = renderToStaticMarkup(await PaginaFinanceiro({ searchParams: Promise.resolve({ mes: "2026-10" }) }));
    expect(mocks.listar).not.toHaveBeenCalled();
    expect(mocks.caixa).not.toHaveBeenCalled();
    expect(html).not.toContain("kpi-valor");
    expect(html).not.toContain('href="/financeiro/dados"');
    expect(html).not.toContain('href="/financeiro/contas-a-pagar');
    expect(html).not.toContain('href="/financeiro/migracao-widesys');
    expect(html).toContain('href="/carteira?aba=financeiro&amp;mes=2026-10"');
    expect(html).not.toContain('href="/recebimentos');
  });

  it("respeita perfis exclusivos mesmo quando a permissão de rota foi concedida", async () => {
    mocks.acesso.mockResolvedValue(politica({ permissoesExtras: '["cadastros.sensiveis","unificacao.ver","importacoes.ver","fiscal.ver","comunicacoes.ver"]' }));
    const html = renderToStaticMarkup(await PaginaFinanceiro({ searchParams: Promise.resolve({ mes: "2026-10" }) }));
    expect(html).not.toContain('href="/financeiro/dados"');
    expect(html).not.toContain('href="/financeiro/migracao-widesys"');
    expect(html).not.toContain('href="/financeiro/importacoes"');
    expect(html).not.toContain('href="/financeiro/notas-fiscais"');
    expect(html).not.toContain('href="/financeiro/automacoes"');
    expect(html).not.toContain('href="/contabilidade');
  });

  it("não oferece links de caixa quando a capacidade foi revogada", async () => {
    mocks.acesso.mockResolvedValue(politica({ permissoesExtras: '["cadastros.sensiveis"]', permissoesNegadas: '["caixa.ver"]' }));
    const html = renderToStaticMarkup(await PaginaFinanceiro({ searchParams: Promise.resolve({ mes: "2026-10" }) }));
    expect(html).not.toContain('href="/caixa');
    expect(html).not.toContain("Saldo de entradas e saídas");
    expect(mocks.caixa).not.toHaveBeenCalled();
    expect(mocks.listar).not.toHaveBeenCalledWith(expect.objectContaining({ dominio: "MOVIMENTO" }));
  });

  it("usa a competência padrão quando o mês é inválido", async () => {
    await PaginaFinanceiro({ searchParams: Promise.resolve({ mes: "2026-13" }) });
    expect(mocks.mes).toHaveBeenCalledOnce();
    expect(mocks.listar).toHaveBeenCalledWith({ dominio: "RECEBER", mes: "2026-09", porPagina: 1 });
  });
});
