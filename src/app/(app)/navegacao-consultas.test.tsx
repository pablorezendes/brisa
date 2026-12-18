import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { montarPolitica, type DadosPolitica } from "@/lib/acesso/politica";

const mocks = vi.hoisted(() => ({
  acesso: vi.fn(), carteira: vi.fn(), redirecionar: vi.fn((url: string) => { throw new Error(url); }),
}));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso, exigirPaginaAcesso: vi.fn() }));
vi.mock("@/lib/acesso/carteira", () => ({ consultarCarteira: mocks.carteira }));
vi.mock("@/lib/consultas/rateios", () => ({ consultarResumoRateios: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirecionar }));

import Ajuda from "./ajuda/page";
import Carteira from "./carteira/page";
import Relatorios from "./relatorios/page";
import Inadimplencia from "./relatorios/inadimplencia/page";
import Resultado from "./relatorios/resultado/page";

function usarPerfil(perfil: string, ajustes: Partial<DadosPolitica> = {}) {
  mocks.acesso.mockResolvedValue(montarPolitica({
    id: "qa", perfil, ativo: true, acessoGlobal: true, permissoesNegadas: "[]",
    permissoesExtras: "[]", regrasAcesso: [], ...ajustes,
  }));
}

const periodo = { searchParams: Promise.resolve({ mes: "2026-12" }) };

beforeEach(() => {
  vi.clearAllMocks();
  usarPerfil("ADMINISTRADOR");
  mocks.carteira.mockResolvedValue({
    clientes: Array.from({ length: 31 }, (_, i) => ({ id: String(i), nome: "José " + i, grupo: "Inquilino", origem: "Brisa" })),
    empreendimentos: [], imoveis: [], contratos: [], titulos: [],
  });
});

describe("ajuda e relatórios levam a tarefas disponíveis", () => {
  it("separa uma baixa de uma nova cobrança e leva aos formulários do Brisa", async () => {
    const html = renderToStaticMarkup(await Ajuda());
    expect(html).toContain('href="/recebimentos?situacao=aberto"');
    expect(html).toContain("Dar baixa em uma cobrança");
    for (const rota of ["/recebimentos/novo", "/financeiro/contas-a-pagar/novo", "/caixa/novo", "/contratos/novo", "/cadastros"]) {
      expect(html).toContain('href="' + rota + '"');
    }
    expect(html).not.toContain("Registre cobranças, pagamentos e movimentações no Widesys");
  });

  it.each(["caixa.editar", "unificacao.ver"])("oculta a ação de baixa para quem pode cobrar mas não tem %s", async permissao => {
    usarPerfil("FINANCEIRO", {
      permissoesExtras: '["cadastros.sensiveis","recebimentos.editar","pagamentos.conciliar","caixa.editar","unificacao.ver"]',
      permissoesNegadas: JSON.stringify([permissao]),
    });
    const html = renderToStaticMarkup(await Ajuda());
    expect(html).toContain('href="/recebimentos/novo"');
    expect(html).not.toContain("Dar baixa");
    if (permissao === "caixa.editar") expect(html).not.toContain('href="/caixa/novo"');
  });

  it("oculta links que redirecionariam para a carteira sem aplicar o filtro", async () => {
    usarPerfil("FINANCEIRO");
    const ajuda = renderToStaticMarkup(await Ajuda());
    const relatorios = renderToStaticMarkup(await Relatorios(periodo));
    expect(ajuda).toContain('href="/indicadores"');
    expect(ajuda).toContain('href="/carteira"');
    expect(ajuda).not.toContain('href="/caixa"');
    expect(ajuda).not.toContain('href="/recebimentos"');
    expect(relatorios).not.toContain('href="/recebimentos');
    expect(relatorios).toContain('href="/executivo?mes=2026-12"');
    await expect(Inadimplencia(periodo)).rejects.toThrow("/relatorios?indisponivel=1&mes=2026-12");
    usarPerfil("FINANCEIRO", { permissoesNegadas: '["painel.ver"]' });
    expect(renderToStaticMarkup(await Ajuda())).not.toContain('href="/indicadores"');
    await expect(Resultado(periodo)).rejects.toThrow("/relatorios?indisponivel=1&mes=2026-12");
    const semPainel = renderToStaticMarkup(await Relatorios(periodo));
    expect(semPainel).not.toContain('href="/executivo');
    expect(semPainel).toContain("Resultado mensal de temporada");
    expect(semPainel).not.toContain("Baixar Resultado mensal de temporada");
    usarPerfil("FINANCEIRO",{permissoesNegadas:'["painel.ver","temporada.ver"]'});
    expect(renderToStaticMarkup(await Relatorios(periodo))).toContain("não tem relatórios disponíveis");
  });

  it("preserva o mês e mostra o destino real do relatório de inadimplência", async () => {
    const html = renderToStaticMarkup(await Relatorios(periodo));
    expect(html).toContain('href="/recebimentos?vencidos=1&amp;mes=2026-12"');
    expect(html).toContain("Ver vencidas em Contas a receber");
    await expect(Inadimplencia(periodo)).rejects.toThrow("/recebimentos?vencidos=1&mes=2026-12");
  });
});

describe("navegação em Minha carteira", () => {
  it("mantém a busca na paginação, limpa ao mudar de seção e preserva a competência", async () => {
    const html = renderToStaticMarkup(await Carteira({ searchParams: Promise.resolve({ aba: "clientes", q: "Jose", mes: "2026-12" }) }));
    expect(html).toContain("José 0");
    expect(html).toContain('href="/carteira?aba=clientes&amp;mes=2026-12&amp;q=Jose&amp;pagina=2"');
    expect(html).toContain('href="/carteira?aba=empreendimentos&amp;mes=2026-12"');
    expect(html).toContain('href="/carteira?aba=clientes&amp;mes=2026-12"');
    expect(html).toContain("Limpar busca");
    expect(html).not.toContain('type="month"');
  });

  it("mantém a contabilidade em consulta com exportação do mês e sem oferecer atalhos operacionais", async () => {
    usarPerfil("CONTABILIDADE");
    const html = renderToStaticMarkup(await Carteira({ searchParams: Promise.resolve({ aba: "financeiro", mes: "2026-12" }) }));
    expect(html).toContain('type="month"');
    expect(html).toContain('href="/carteira/exportar?mes=2026-12"');
    expect(html).toContain('href="/contabilidade?mes=2026-12"');
    expect(html).not.toContain('href="/financeiro');
    expect(renderToStaticMarkup(await Ajuda())).not.toContain("+ Novo");
  });

  it("oculta o acesso aos livros na ajuda e carteira com bloqueios de escopo", async () => {
    usarPerfil("CONTABILIDADE", { regrasAcesso: [{ tipo: "PESSOA", recursoId: "privada", efeito: "BLOQUEAR" }] });
    expect(renderToStaticMarkup(await Carteira(periodo))).not.toContain('href="/contabilidade');
    expect(renderToStaticMarkup(await Ajuda())).not.toContain('href="/contabilidade');
  });

  it("não consulta registros nem oferece atalhos sem acesso à carteira", async () => {
    usarPerfil("OPERADOR", { permissoesNegadas: '["carteira.ver"]' });
    const html = renderToStaticMarkup(await Carteira(periodo));
    expect(mocks.carteira).not.toHaveBeenCalled();
    expect(html).toContain("Seu acesso ainda não foi liberado");
    expect(html).not.toContain('href="/carteira');
  });
});
