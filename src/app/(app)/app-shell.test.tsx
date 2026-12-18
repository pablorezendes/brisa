import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { montarPolitica, navegacaoAcesso, type DadosPolitica } from "@/lib/acesso/politica";

const mocks = vi.hoisted(() => ({ pathname: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: mocks.pathname }));

import AppShell from "./app-shell";

function renderizar(ajustes: Partial<DadosPolitica> = {}) {
  const acesso = montarPolitica({
    id: "usuario-teste", perfil: "ADMINISTRADOR", ativo: true, acessoGlobal: true,
    permissoesExtras: "[]", permissoesNegadas: "[]", regrasAcesso: [], ...ajustes,
  });
  return renderToStaticMarkup(<AppShell nome="Pessoa de teste" perfil={acesso.perfil} acesso={navegacaoAcesso(acesso)} sair={async () => {}}>Conteúdo</AppShell>);
}

function grupo(html: string, id: string) {
  return html.match(new RegExp(`<details\\b[^>]*id="submenu-financeiro-${id}"[^>]*>[\\s\\S]*?<\\/details>`))?.[0];
}

beforeEach(() => {
  mocks.pathname.mockReturnValue("/financeiro");
});

describe("apresentação de indicadores", () => {
  it("destaca Indicadores depois de Executivo e identifica o contexto Visão", () => {
    mocks.pathname.mockReturnValue("/indicadores");
    const html = renderizar();
    const nav = html.slice(html.indexOf("<nav "), html.indexOf("</nav>"));
    const links = [...nav.matchAll(/href="([^"]+)"/g)].map(link => link[1]);
    expect(links.slice(0, 3)).toEqual(["/carteira", "/executivo", "/indicadores"]);
    expect(nav.match(/<a\b[^>]*href="\/indicadores"[^>]*>/)?.[0]).toContain('aria-current="page"');
    expect(html).toContain('<span class="font-medium">Visão</span>');
    expect(html).toContain('<span class="font-semibold text-[#25383b]">Indicadores</span>');
  });

  it("oculta a apresentação para usuários com carteira restrita", () => {
    const html = renderizar({ perfil: "FINANCEIRO", acessoGlobal: false });
    expect(html).not.toContain('href="/indicadores"');
  });
});

describe("acesso direto à Contabilidade", () => {
  it("destaca o módulo no menu com um link e identifica o destino atual", () => {
    mocks.pathname.mockReturnValue("/contabilidade");
    const admin = renderizar();
    const nav = admin.slice(admin.indexOf("<nav "), admin.indexOf("</nav>"));
    const pos = nav.indexOf('href="/contabilidade"');
    expect(pos).toBeGreaterThan(nav.indexOf('id="submenu-financeiro"'));
    expect(pos).toBeLessThan(nav.indexOf('id="submenu-cadastros"'));
    const contador = renderizar({ perfil: "CONTABILIDADE" });
    expect(contador.match(/href="\/contabilidade"/g)).toHaveLength(1);
    expect(contador).toContain('aria-current="page"');
    expect(contador).toContain('<span class="font-semibold text-[#25383b]">Contabilidade</span>');
    expect(contador).not.toContain('id="submenu-financeiro"');
    expect(contador).not.toContain('href="/financeiro/comissoes"');
  });
  it("oculta o módulo de outros perfis e do contador com carteira restrita", () => {
    for (const perfil of ["FINANCEIRO", "OPERADOR", "SOCIO", "CONSULTA"]) {
      expect(renderizar({ perfil, permissoesExtras: '["contabilidade.ver"]' })).not.toContain('href="/contabilidade"');
    }
    expect(renderizar({ perfil: "CONTABILIDADE", acessoGlobal: false })).not.toContain('href="/contabilidade"');
  });
});

it("mantém cadastros e contratos sem o atalho para revisar e corrigir cadastros", () => {
  mocks.pathname.mockReturnValue("/cadastros");
  const html = renderizar();
  expect(html).toContain('href="/cadastros"');
  expect(html).toContain('href="/contratos"');
  expect(html).not.toMatch(/Revisar e corrigir cadastros|href="\/cadastros\/governanca/);
});

describe("menu financeiro por tarefa", () => {
  it.each(["ADMINISTRADOR", "FINANCEIRO", "OPERADOR"])("abre Financeiro antes de Cadastros para %s", perfil => {
    const html = renderizar({ perfil });
    const nav = html.slice(html.indexOf('<nav '), html.indexOf('</nav>'));
    expect(nav).toContain('aria-expanded="true" aria-controls="submenu-financeiro"');
    expect(nav).toContain('aria-expanded="false" aria-controls="submenu-cadastros"');
    expect(nav.indexOf('id="submenu-financeiro"')).toBeLessThan(nav.indexOf('id="submenu-cadastros"'));
    expect(grupo(nav, "banco")).toMatch(/^<details[^>]*\bopen=""/);
  });

  it("ao mudar para Cadastros dá prioridade ao módulo escolhido", () => {
    mocks.pathname.mockReturnValue("/cadastros/unidades");
    const html = renderizar();
    expect(html).toContain('aria-expanded="false" aria-controls="submenu-financeiro"');
    expect(html).toContain('aria-expanded="true" aria-controls="submenu-cadastros"');
  });

  it("destaca cinco caminhos do dia a dia e mantém comissões próprias para o administrador", () => {
    const html = renderizar();
    const financeiro = html.slice(html.indexOf('id="submenu-financeiro"'));
    const principais = financeiro.slice(0, financeiro.indexOf("<details"));
    expect([...principais.matchAll(/href="([^"]+)"/g)].map((link) => link[1])).toEqual([
      "/financeiro", "/recebimentos", "/financeiro/contas-a-pagar",
      "/caixa", "/financeiro/comissoes",
    ]);
    expect(principais).toContain("Resumo financeiro");
    expect(principais).toContain("Entradas e saídas");
    expect(html).not.toContain("/paineis/cobranca");
    expect(html).toContain("Conta a receber");
    expect(html).toContain("/cadastros/fornecedores?novo=1");
    expect(grupo(html, "banco")).toContain("Banco e serviços");
    expect(grupo(html, "banco")).toMatch(/^<details[^>]*\bopen=/);
    expect(grupo(html, "importacoes")).toBeUndefined();
  });

  it("mantém operação bancária no financeiro e concentra as capturas em integrações", () => {
    const html = renderizar();
    expect([...grupo(html, "banco")!.matchAll(/href="([^"]+)"/g)].map((link) => link[1])).toEqual([
      "/financeiro/boletos", "/financeiro/conciliacao", "/financeiro/contas-bancarias",
      "/financeiro/notas-fiscais",
    ]);
    expect(html).not.toContain('href="/financeiro/importacoes"');
    expect(html).not.toContain('href="/unificacao"');
    for (const href of ["/financeiro/automacoes", "/financeiro/migracao-widesys", "/integracoes/sicoob"]) {
      expect(grupo(html, "banco")).not.toContain(`href="${href}"`);
      expect([...html.matchAll(new RegExp(`href="${href}"`, "g"))]).toHaveLength(1);
    }
  });

  it.each([
    ["/financeiro/conciliacao", "banco", "Conciliação bancária"],
  ])("abre o grupo da rota %s e mantém o link e o breadcrumb reconhecíveis", (pathname, id, rotulo) => {
    mocks.pathname.mockReturnValue(pathname);
    const html = renderizar();
    expect(html).toContain('aria-expanded="true" aria-controls="submenu-financeiro"');
    expect(html).toContain('id="submenu-financeiro" aria-hidden="false"');
    expect(grupo(html, id)).toMatch(/^<details[^>]*\bopen=""/);
    expect(grupo(html, id)).toMatch(new RegExp(`<a\\b[^>]*aria-current="page"[^>]*>[\\s\\S]*?${rotulo}`));
    expect(html).toContain(`<span class="font-semibold text-[#25383b]">${rotulo}</span>`);
  });

  it.each([
    ["/financeiro/contas-a-receber", "/recebimentos", "Contas a receber"],
    ["/financeiro/movimentacoes", "/caixa", "Entradas e saídas"],
  ])("reconhece o alias %s sem acrescentar outro link ao menu", (pathname, href, rotulo) => {
    mocks.pathname.mockReturnValue(pathname);
    const html = renderizar();
    expect(html).toContain('aria-expanded="true" aria-controls="submenu-financeiro"');
    const linkAtivo = html.match(new RegExp(`<a\\b[^>]*href="${href}"[^>]*>`))?.[0];
    expect(linkAtivo).toContain('aria-current="page"');
    expect(html).not.toContain(`href="${pathname}"`);
    expect(html).toContain(`<span class="font-semibold text-[#25383b]">${rotulo}</span>`);
  });

  it("financeiro sem concessões não recebe atalhos sensíveis ou administrativos", () => {
    const html = renderizar({ perfil: "FINANCEIRO" });
    expect(html).not.toContain('href="/recebimentos"');
    expect(html).not.toContain('/caixa/novo');
    expect(html).not.toContain('/cadastros/fornecedores?novo=1');
    expect(html).toContain('href="/financeiro/boletos"');
    for (const href of ["/financeiro/dados", "/financeiro/contas-a-pagar", "/financeiro/comissoes", "/financeiro/importacoes", "/financeiro/automacoes", "/financeiro/notas-fiscais", "/financeiro/conciliacao"]) {
      expect(html).not.toContain(`href="${href}"`);
    }
    expect(grupo(html, "importacoes")).toBeUndefined();
  });

  it("filtra antes de agrupar e elimina grupos vazios sem dar comissões por exceção", () => {
    const html = renderizar({
      perfil: "FINANCEIRO", permissoesExtras: '["unificacao.ver","cadastros.sensiveis","comissoes.ver"]',
      permissoesNegadas: '["boletos.ver","contas.ver"]',
    });
    expect(html).not.toContain('href="/financeiro/dados"');
    expect(html).toContain('href="/financeiro/contas-a-pagar"');
    expect(grupo(html, "banco")).toBeUndefined();
    expect(grupo(html, "importacoes")).toBeUndefined();
    expect(html).not.toContain('href="/financeiro/comissoes"');
    expect(html).not.toContain('href="/financeiro/importacoes"');
  });

  it("carteira restrita não recebe o módulo financeiro nem grupos secundários", () => {
    const html = renderizar({ perfil: "FINANCEIRO", acessoGlobal: false, permissoesExtras: '["unificacao.ver","cadastros.sensiveis"]' });
    expect(html).toContain('href="/carteira"');
    expect(html).not.toContain('id="submenu-financeiro"');
    expect(grupo(html, "banco")).toBeUndefined();
    expect(grupo(html, "importacoes")).toBeUndefined();
  });

  it.each([
    ["/integracoes", "Central de integrações"],
    ["/integracoes/sicoob", "Sicoob"],
    ["/financeiro/migracao-widesys", "Capturas do Widesys"],
    ["/financeiro/automacoes", "E-mail e WhatsApp"],
    ["/financeiro/notas-fiscais/configuracao", "Configuração NFS-e"],
  ])("mantém a rota %s apenas no contexto Integrações", (pathname, rotulo) => {
    mocks.pathname.mockReturnValue(pathname);
    const html = renderizar();
    expect(html).toContain('aria-expanded="true" aria-controls="submenu-integracoes"');
    expect(html).toContain('aria-expanded="false" aria-controls="submenu-financeiro"');
    expect(html).toContain('<span class="font-medium">Integrações</span>');
    expect(html).toContain(`<span class="font-semibold text-[#25383b]">${rotulo}</span>`);
    expect([...html.matchAll(/aria-current="page"/g)]).toHaveLength(1);
  });

  it("o financeiro autorizado conserva somente o acesso às capturas, não ganha configuração de conectores", () => {
    const html = renderizar({ perfil: "FINANCEIRO", permissoesExtras: '["importacoes.ver","cadastros.sensiveis","integracoes.gerenciar"]' });
    expect(html).toContain('id="submenu-integracoes"');
    expect(html).toContain('href="/financeiro/migracao-widesys"');
    for (const href of ["/integracoes", "/integracoes/sicoob", "/financeiro/automacoes", "/financeiro/notas-fiscais/configuracao"]) {
      expect(html).not.toContain(`href="${href}"`);
    }
  });

  it("oculta Integrações quando não há destino autorizado", () => {
    const html = renderizar({ perfil: "FINANCEIRO" });
    expect(html).not.toContain('id="submenu-integracoes"');
  });
});
