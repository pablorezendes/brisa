import Link from "next/link";
import { Children, isValidElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DominioUnificacao, LinhaUnificada, ListaUnificada } from "@/lib/unificacao/tipos";

const mocks = vi.hoisted(() => ({
  perfil: vi.fn(), acesso: vi.fn(), listar: vi.fn(), conferencia: vi.fn(), exclusao: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/autorizacao", () => ({ perfilAtual: mocks.perfil }));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso }));
vi.mock("@/lib/consultas/unificacao", () => ({ listarUnificados: mocks.listar, listarTitulosFinanceiros: mocks.listar }));
vi.mock("@/app/(app)/unificacao/actions", () => ({ sincronizarUnificacao: vi.fn(), sincronizarUnificacaoNaTela: vi.fn() }));
vi.mock("@/components/acao-autorizada", () => ({ AcaoAutorizada: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/botao-unificacao", () => ({ BotaoUnificacao: ({ children }: { children: ReactNode }) => <button>{children}</button> }));
vi.mock("@/components/formulario-na-tela", () => ({ FormularioNaTela: ({ children }: { children: ReactNode }) => <form data-formulario-na-tela="true">{children}</form> }));
vi.mock("@/components/janela-contextual", () => ({ JanelaContextual: ({ titulo, retorno, children }: { titulo: string; retorno: string; children: ReactNode }) => <div data-janela="true" data-retorno={retorno}><h2>{titulo}</h2>{children}</div> }));
vi.mock("@/components/conferencia-registro", () => ({ ConferenciaRegistro: mocks.conferencia }));
vi.mock("@/app/(app)/cadastros/governanca/exclusao", () => ({ TelaExclusao: mocks.exclusao }));
vi.mock("@/components/excluir-registro-link", () => ({
  ExcluirUnificadoLink: ({ registro, href }: { registro: LinhaUnificada; href?: string }) => <a data-excluir={registro.chave} href={href ?? `/cadastros/governanca?origemId=${encodeURIComponent(registro.chave)}`}>Excluir da plataforma</a>,
}));
vi.mock("@/components/ui", () => ({
  Card: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  Dinheiro: ({ centavos }: { centavos?: number | null }) => <span>{centavos ?? 0}</span>,
  Kpi: ({ rotulo, valor }: { rotulo: string; valor: ReactNode }) => <div>{rotulo}{valor}</div>,
  PageHeader: ({ titulo, acoes }: { titulo: string; acoes: ReactNode }) => <header><h1>{titulo}</h1>{acoes}</header>,
  Sigilo: ({ children }: { children: ReactNode }) => children,
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  btnPrimario: "btn", btnSecundario: "btn", inputBase: "input",
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("ACESSO_NEGADO"); } }));

import { OperacaoUnificada } from "./operacao-unificada";
import { TabelaOperacaoUnificada, type LinhaTabelaOperacao } from "./tabela-operacao-unificada";
import { ResumoOperacaoUnificada } from "./resumo-operacao-unificada";

const filtrosCanonicos = {
  q: "Conta com espaço", mes: "2026-06",
  de: "2026-06-01", ate: "2026-06-30", pagina: "3", vencidos: "1",
};
const filtros = { ...filtrosCanonicos, origem: "PLANILHA", estado: "PENDENTE" };
const cenarios = [
  { base: "/financeiro/contas-a-pagar", dominio: "PAGAR" },
  { base: "/financeiro/contas-a-receber", dominio: "RECEBER" },
  { base: "/recebimentos", dominio: "RECEBER" },
] as const;

function registro(dominio: DominioUnificacao = "PAGAR"): LinhaUnificada {
  const chave = `WIDESYS:${dominio}:teste_1`;
  return {
    chave, dominio, origem: "WIDESYS", origemId: "teste_1", titulo: "Registro de teste", descricao: "Fonte preservada",
    href: "/cadastros/pessoas/fixture", hash: "fixture", qualidade: "OK", motivos: [], campos: {}, nomeNorm: "REGISTRO",
    estado: "ATIVO", origens: ["WIDESYS"], fontes: [chave], versao: 1, candidatos: [], avisos: [], contabiliza: true, conferidoPorRegra: true,
    divergencias: [], valor: 10000, pago: 0, aberto: 10000,
  };
}

function lista(dominio: DominioUnificacao = "PAGAR"): ListaUnificada {
  return {
    itens: [registro(dominio)], total: 100, pagina: 3, paginas: 4, porPagina: 25, sincronizado: true,
    resumo: { ativos: 1, pendentes: 1, vinculados: 0, quarentena: 0, devido: 0, pago: 0, aberto: 0, devidoPendente: 10000, pagoPendente: 0, abertoPendente: 10000, entradas: 0, saidas: 0, vencidos: 0, valorVencido: 0 },
  };
}

function links(html: string, texto: string): URL[] {
  return [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)]
    .filter((match) => match[2] === texto)
    .map((match) => new URL(match[1].replaceAll("&amp;", "&"), "http://brisa.test"));
}

function conferirContexto(url: URL, base: string, extras: Record<string, string> = {}) {
  expect(url.pathname).toBe(base);
  expect(Object.fromEntries(url.searchParams)).toEqual({ ...filtrosCanonicos, ...extras });
}

function linhasEnviadasAoCliente(arvore: ReactNode): LinhaTabelaOperacao[] {
  for (const filho of Children.toArray(arvore)) {
    if (!isValidElement<{ itens?: LinhaTabelaOperacao[]; children?: ReactNode }>(filho)) continue;
    if (filho.type === TabelaOperacaoUnificada) return filho.props.itens!;
    const itens = linhasEnviadasAoCliente(filho.props.children);
    if (itens.length) return itens;
  }
  return [];
}

function resumoEnviadoAoCliente(arvore: ReactNode): ComponentProps<typeof ResumoOperacaoUnificada> | undefined {
  for (const filho of Children.toArray(arvore)) {
    if (!isValidElement<ComponentProps<typeof ResumoOperacaoUnificada> & { children?: ReactNode }>(filho)) continue;
    if (filho.type === ResumoOperacaoUnificada) return filho.props;
    const resumo = resumoEnviadoAoCliente(filho.props.children);
    if (resumo) return resumo;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.perfil.mockResolvedValue("ADMINISTRADOR");
  mocks.acesso.mockResolvedValue({ usuarioId: "teste", perfil: "ADMINISTRADOR", ativo: true, global: true, regras: [], permissoes: ["cadastros.sensiveis", "governanca.editar", "financeiro.ver", "unificacao.ver", "caixa.ver"] });
  mocks.listar.mockResolvedValue(lista());
  mocks.conferencia.mockResolvedValue(<p>Conteúdo da conferência</p>);
  mocks.exclusao.mockResolvedValue(<p>Conteúdo da exclusão</p>);
});

describe("popup financeiro integrado à lista SSR", () => {
  it("abre detalhes e exclusão na própria lista, preservando filtros e página", async () => {
    const itens = linhasEnviadasAoCliente(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar", parametros: filtros }));
    const arvore = TabelaOperacaoUnificada({ itens, financeiro: true, exibirDominio: false, exibirValor: false, contextual: true });
    const tipos: unknown[] = [];
    function conferir(filhos: ReactNode) {
      Children.forEach(filhos, filho => {
        if (!isValidElement<{ href?: string; children?: ReactNode }>(filho)) return;
        if (filho.props.href?.includes("painel=")) {
          tipos.push(filho.type);
          const url = new URL(filho.props.href, "http://brisa.test");
          expect(url.pathname).toBe("/financeiro/contas-a-pagar");
          expect(url.searchParams.get("pagina")).toBe("3");
          expect(url.searchParams.get("q")).toBe(filtros.q);
        }
        conferir(filho.props.children);
      });
    }
    conferir(arvore);
    expect(tipos).toEqual([Link, Link, Link]);
  });

  it("evita que o filtro seja recriado no lugar da tabela e preserva a situação no popup", async () => {
    const arvore = await OperacaoUnificada({ dominio: "RECEBER", titulo: "Receber", base: "/recebimentos", parametros: { mes: "2026-12", situacao: "aberto" } });
    const html = renderToStaticMarkup(arvore);
    expect(html.match(/name="q"/g)).toHaveLength(1);
    expect(links(html, "Ver detalhes")[0].searchParams.get("situacao")).toBe("aberto");
    expect(links(html, "Recebidas")[0].searchParams.get("situacao")).toBe("quitado");
    expect(links(html, "Vencidas")[0].searchParams.has("situacao")).toBe(false);
    expect(links(html, "Todas")[0].searchParams.get("mes")).toBe("2026-12");
  });

  it("mantém navegação financeira curta, sem abas de cadastro", async () => {
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar" }));
    const nav = html.match(/<nav aria-label="Atalhos por situação"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    expect(nav).toContain("Vencidas");
    expect(nav).toContain("Em aberto");
    expect(nav).toContain("Pagas");
    expect(nav).not.toContain("/recebimentos");
    expect(nav).not.toContain("Pessoas");
    expect(nav).not.toContain("Contratos");
    expect(nav).not.toContain("Resolver duplicidades");
    expect(nav?.match(/<a /g)).toHaveLength(4);
  });

  it("filtra também os atalhos pela permissão efetiva, não apenas pelo perfil", async () => {
    mocks.perfil.mockResolvedValue("FINANCEIRO");
    mocks.acesso.mockResolvedValue({ usuarioId: "teste", perfil: "FINANCEIRO", ativo: true, global: true, regras: [], permissoes: ["financeiro.ver", "cadastros.sensiveis"] });
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar" }));
    const nav = html.match(/<nav aria-label="Atalhos por situação"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    expect(nav).toContain("Vencidas");
    expect(html).not.toContain("Ver detalhes");
    expect(nav).not.toContain("Dados do Widesys");
    expect(nav).not.toContain("Entradas e saídas");
  });

  it("recolhe filtros opcionais e retira as ferramentas de comparação", async () => {
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar" }));
    expect(html).toMatch(/<details[^>]*><summary[^>]*>Mais filtros<\/summary>/);
    expect(html).toContain('name="estado"');
    expect(html).toContain('name="de"');
    expect(html).toContain('name="ate"');
    expect(html).toContain('vencidos=1');
    expect(html).not.toContain("Ferramentas de conferência e base original");
    expect(html).not.toContain("Reanalisar correspondências");
    expect(html).not.toContain("Entenda a situação");
  });

  it("mostra filtros avançados aplicados e preserva o filtro de data", async () => {
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar", parametros: { de: "2026-06-01", vencidos: "1", estado: "ATIVO" } }));
    expect(html).toMatch(/<details[^>]*open=""[^>]*><summary[^>]*>Mais filtros · há filtros aplicados/);
    expect(html).toContain('value="2026-06-01"');
    expect(mocks.listar).toHaveBeenCalledWith(expect.objectContaining({ de: "2026-06-01", vencidos: true }));
  });

  it.each(["PAGAR", "RECEBER"] as const)("deixa o intervalo de vencimento visível e separado da competência em %s", async dominio => {
    const parametros = { de: "2026-11-18", ate: "2026-12-17" };
    const base = dominio === "PAGAR" ? "/financeiro/contas-a-pagar" : "/recebimentos";
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio, titulo: "Contas", base, parametros }));
    const filtros = html.split("<details")[0];
    expect(filtros).toContain("Vencimento de");
    expect(filtros).toContain("Vencimento até");
    expect(filtros).toContain("Competência");
    expect(html.match(/name="de"/g)).toHaveLength(1);
    expect(html.match(/name="ate"/g)).toHaveLength(1);
    expect(mocks.listar).toHaveBeenCalledWith(expect.objectContaining({ ...parametros, mes: "", dominio }));
  });

  it("envia somente o DTO exibido e preserva as 25 linhas da paginação", async () => {
    mocks.acesso.mockResolvedValue({ usuarioId: "teste", perfil: "ADMINISTRADOR", ativo: true, global: true, regras: [], permissoes: ["cadastros.sensiveis", "governanca.editar", "financeiro.ver", "unificacao.ver", "caixa.ver", "despesas.ver", "despesas.editar"] });
    const dados = lista();
    dados.itens = Array.from({ length: 25 }, (_, indice) => ({
      ...registro(), chave: `WIDESYS:PAGAR:linha_${indice}`, titulo: `Título ${indice}`,
      hash: "SEGREDO_HASH", documento: "SEGREDO_DOCUMENTO", nomeNorm: "SEGREDO_NORMALIZADO",
      pessoaChave: "SEGREDO_VINCULO", proveniencia: { payload: "SEGREDO_PAYLOAD" },
      campos: { comissao: { rotulo: "Comissão", valor: "SEGREDO_COMISSAO" } },
      candidatos: [{ chave: "SEGREDO_CANDIDATO", titulo: "SEGREDO_NOME", descricao: "SEGREDO_CONTATO", motivos: [] }],
    }));
    mocks.listar.mockResolvedValue(dados);
    const itens = linhasEnviadasAoCliente(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar" }));
    expect(itens).toHaveLength(25);
    expect(itens[24].titulo).toBe("Título 24");
    expect(itens[0]).not.toHaveProperty("correspondencias");
    expect(JSON.stringify(itens)).not.toContain("SEGREDO");
    expect(Object.keys(itens[0]).sort()).toEqual(["chave", "dominio", "titulo", "descricao", "origens", "vencido", "ocultarDetalhe", "papeis", "estado", "conferidoManualmente", "conferidoPorRegra", "conferidoNaOrigem", "cancelado", "informativo", "contabiliza", "aviso", "impacto", "data", "competencia", "valor", "pago", "aberto", "natureza", "hrefDetalhe", "hrefCadastro", "exclusao", "rateio"].sort());
    expect(itens[0].rateio).toEqual({ origemChave: "WIDESYS:PAGAR:linha_0" });
  });

  it("não envia ação de rateio sem permissão própria de edição", async () => {
    mocks.perfil.mockResolvedValue("FINANCEIRO");
    mocks.acesso.mockResolvedValue({ usuarioId: "financeiro", perfil: "FINANCEIRO", ativo: true, global: true, regras: [], permissoes: ["cadastros.sensiveis", "financeiro.ver", "despesas.ver"] });
    const arvore = await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar" });
    expect(linhasEnviadasAoCliente(arvore)[0].rateio).toBeUndefined();
    const html = renderToStaticMarkup(arvore);
    expect(html).toContain("Custos por empreendimento");
    expect(html).not.toContain("Nova despesa");
    expect(html).not.toContain("Organizar despesa");
  });

  it("mostra a inclusão nos totais sem sugerir comparações antigas", async () => {
    const dados = lista("RECEBER");
    dados.itens[0] = { ...dados.itens[0], conferidoNaOrigem: true, candidatos: [{ chave: "BRISA:RECEBER:outro", titulo: "Outro registro", descricao: "Comparação anterior", motivos: [] }] };
    mocks.listar.mockResolvedValue(dados);
    const arvore = await OperacaoUnificada({ dominio: "RECEBER", titulo: "Receber", base: "/recebimentos" });
    expect(linhasEnviadasAoCliente(arvore)[0].conferidoPorRegra).toBe(true);
    const html = renderToStaticMarkup(arvore);
    expect(html).toContain(">Em aberto<");
    expect(html).not.toContain("Entenda a situação");
    expect(html).not.toContain("correspondência(s) para comparar");
    expect(html).not.toMatch(/<button[^>]*>Conferir<\/button>/);
  });

  it("não envia montantes que não são exibidos em cadastros", async () => {
    const dados = lista("PESSOA");
    dados.itens[0] = { ...dados.itens[0], valor: 456789, pago: 123456, aberto: 333333, natureza: "NAO_EXIBIDA" };
    mocks.listar.mockResolvedValue(dados);
    const itens = linhasEnviadasAoCliente(await OperacaoUnificada({ dominio: "PESSOA", titulo: "Cadastros", base: "/cadastros/base-unificada" }));
    expect(itens[0]).toMatchObject({ valor: null, pago: null, aberto: null, natureza: null });
  });

  it("a base cadastral não envia um resumo financeiro ao cliente", async () => {
    const dados = lista();
    dados.resumo = {
      ...dados.resumo, ativos: 12, vinculados: 3, pendentes: 4, quarentena: 2,
      devido: 987654, pago: 123456, aberto: 864198, entradas: 765432, saidas: 234567,
      abertoPendente: 345678, devidoPendente: 456789, pagoPendente: 111111,
    };
    mocks.listar.mockResolvedValue(dados);
    const arvore = await OperacaoUnificada({ titulo: "Base cadastral", base: "/cadastros/base-unificada" });
    expect(resumoEnviadoAoCliente(arvore)).toBeUndefined();
  });

  it("não envia URL de exclusão a financeiro, mesmo com a permissão extra", async () => {
    mocks.perfil.mockResolvedValue("FINANCEIRO");
    mocks.acesso.mockResolvedValue({ usuarioId: "financeiro", perfil: "FINANCEIRO", ativo: true, global: true, regras: [], permissoes: ["cadastros.sensiveis", "governanca.editar"] });
    const arvore = await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar" });
    expect(linhasEnviadasAoCliente(arvore)[0].exclusao).toBeNull();
    expect(renderToStaticMarkup(arvore)).not.toContain("Excluir da plataforma");
  });

  it("mantém devido, pago e aberto na apresentação compacta rotulada", async () => {
    const dados = lista();
    dados.itens[0] = { ...dados.itens[0], valor: 987600, pago: 345200, aberto: 642400 };
    mocks.listar.mockResolvedValue(dados);
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar" }));
    expect(html).toContain('class="tabela tabela--acoes tabela-operacional tabela-financeira"');
    const compacta = html.match(/<td class="tabela-valores-agrupados">([\s\S]*?)<\/td>/)?.[1];
    expect(compacta).toContain("<dt>Devido</dt>");
    expect(compacta).toContain("<dt>Pago</dt>");
    expect(compacta).toContain("<dt>Aberto</dt>");
    for (const valor of [987600, 345200, 642400]) {
      expect(compacta).toContain(`<span>${valor}</span>`);
      expect(html).toContain(`<td class="tabela-valor-separado text-right!"><span>${valor}</span></td>`);
    }
  });

  it("não agrupa colunas da central que mistura domínios", async () => {
    const html = renderToStaticMarkup(await OperacaoUnificada({ titulo: "Consulta", base: "/unificacao", parametros: { dominio: "PAGAR" } }));
    expect(html).not.toContain("tabela-financeira");
    expect(html).not.toContain("tabela-valores-agrupados");
  });

  it.each(cenarios)("mantém ações e contexto da lista em $base", async ({ base, dominio }) => {
    mocks.listar.mockResolvedValue(lista(dominio));
    const chave = registro(dominio).chave;
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio, titulo: "Financeiro", base, parametros: filtros }));
    for (const texto of ["Registro de teste", "Ver detalhes"]) {
      const alvos = links(html, texto);
      expect(alvos).toHaveLength(1);
      conferirContexto(alvos[0], base, { registro: chave, painel: "detalhe" });
    }
    if (dominio === "RECEBER") {
      expect(html).not.toMatch(/<button[^>]*>Conferir<\/button>/);
      expect(links(html, "Conferir")).toHaveLength(0);
      expect(links(html, "Revisar e resolver")).toHaveLength(0);
      expect(html).toContain('<th class="tabela-valor-separado text-right!">Recebido</th>');
      expect(html).toContain("<dt>Recebido</dt>");
      expect(html).not.toContain("<dt>Pago</dt>");
    }
    expect(links(html, "Excluir da plataforma")).toHaveLength(0);
    expect(html).toMatch(/<button[^>]*>Excluir da plataforma<\/button>/);
    expect(html).toContain('aria-label="Selecionar todos os registros desta página"');
    conferirContexto(links(html, "Anterior")[0], base, { pagina: "2" });
    conferirContexto(links(html, "Próxima")[0], base, { pagina: "4" });
    expect(html).not.toContain('data-formulario-na-tela="true"');
    expect(html).not.toContain('href="/cadastros/pessoas/fixture"');
    expect(html).not.toContain("Abrir lançamento");
    expect(html).not.toContain('href="/cadastros/governanca');
    expect(mocks.conferencia).not.toHaveBeenCalled();
    expect(mocks.exclusao).not.toHaveBeenCalled();
    expect(mocks.listar).toHaveBeenCalledWith(expect.objectContaining({ ...filtrosCanonicos, origem: undefined, estado: undefined, dominio, pagina: 3, vencidos: true }));
  });

  it.each(["25", "50", "100"])("preserva %s registros por página nos filtros e na navegação", async porPagina => {
    const arvore = await OperacaoUnificada({ dominio: "PAGAR", titulo: "Pagar", base: "/financeiro/contas-a-pagar", parametros: { ...filtros, porPagina } });
    const html = renderToStaticMarkup(arvore);
    expect(mocks.listar).toHaveBeenCalledWith(expect.objectContaining({ porPagina: Number(porPagina) }));
    expect(html).toContain(`value="${porPagina}" selected=""`);
    if (porPagina !== "25") expect(links(html, "Próxima")[0].searchParams.get("porPagina")).toBe(porPagina);
  });

  it.each(cenarios)("abre detalhes em $base e descarta parâmetros de comparação", async ({ base, dominio }) => {
    mocks.listar.mockResolvedValue(lista(dominio));
    const chave = registro(dominio).chave;
    const parametros = { ...filtros, registro: chave, painel: "detalhe", destino: `BRISA:${dominio}:principal`, buscarDestino: "principal distinto" };
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio, titulo: "Financeiro", base, parametros }));
    expect(mocks.conferencia).toHaveBeenCalledTimes(1);
    expect(mocks.exclusao).not.toHaveBeenCalled();
    const argumentos = mocks.conferencia.mock.calls[0][0];
    expect(argumentos.chave).toBe(chave);
    expect(argumentos.parametros).toEqual({ ...parametros, origem: undefined, estado: "", destino: undefined, buscarDestino: undefined });
    conferirContexto(new URL(argumentos.contexto.retorno, "http://brisa.test"), base);
    conferirContexto(new URL(argumentos.contexto.hrefDetalhe, "http://brisa.test"), base, { registro: chave, painel: "detalhe" });
    conferirContexto(new URL(argumentos.contexto.hrefExcluir, "http://brisa.test"), base, { registro: chave, painel: "excluir" });
    expect(html).toContain('data-janela="true"');
    expect(html).toContain("Detalhes do lançamento");
    expect(html).toContain("Conteúdo da conferência");
  });

  it.each(cenarios)("abre somente confirmação de exclusão em $base", async ({ base, dominio }) => {
    mocks.listar.mockResolvedValue(lista(dominio));
    const chave = registro(dominio).chave;
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio, titulo: "Financeiro", base, parametros: { ...filtros, registro: chave, painel: "excluir" } }));
    expect(mocks.exclusao).toHaveBeenCalledTimes(1);
    expect(mocks.conferencia).not.toHaveBeenCalled();
    const argumentos = mocks.exclusao.mock.calls[0][0];
    expect(argumentos).toEqual({ tipo: "TITULO", origemId: chave, contexto: { retorno: expect.any(String) } });
    conferirContexto(new URL(argumentos.contexto.retorno, "http://brisa.test"), base);
    expect(html).toContain("Excluir ou restaurar registro");
    expect(html).toContain("Conteúdo da exclusão");
  });

  it.each([
    { registro: "WIDESYS:RECEBER:outro_dominio", painel: "detalhe" },
    { registro: "BRISA:PAGAR:arquivado", painel: "excluir" },
    { registro: "WIDESYS:PESSOA:pessoa", painel: "detalhe" },
    { registro: "PLANILHA:PAGAR:origem_nao_canonica", painel: "detalhe" },
    { registro: "WIDESYS:PAGAR:../alvo", painel: "excluir" },
    { registro: "WIDESYS:PAGAR:", painel: "detalhe" },
    { registro: "WIDESYS:PAGAR:teste_1", painel: "inexistente" },
    { registro: "WIDESYS:PAGAR:teste_1" },
    { painel: "excluir" },
  ])("não abre popup para seleção inválida $registro/$painel", async (selecao) => {
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio: "PAGAR", titulo: "Financeiro", base: "/financeiro/contas-a-pagar", parametros: { ...filtros, ...selecao } }));
    expect(mocks.conferencia).not.toHaveBeenCalled();
    expect(mocks.exclusao).not.toHaveBeenCalled();
    expect(html).not.toContain('data-janela="true"');
  });

  it("mantém os detalhes e cadastros externos nos demais domínios", async () => {
    mocks.listar.mockResolvedValue(lista("MOVIMENTO"));
    const chave = registro("MOVIMENTO").chave;
    const html = renderToStaticMarkup(await OperacaoUnificada({ dominio: "MOVIMENTO", titulo: "Caixa", base: "/caixa", parametros: { registro: chave, painel: "detalhe" } }));
    const detalhe = links(html, "Ver detalhes")[0];
    expect(detalhe.pathname).toBe(`/unificacao/${encodeURIComponent(chave)}`);
    expect(links(html, "Abrir lançamento")[0].pathname).toBe("/cadastros/pessoas/fixture");
    expect(links(html, "Excluir da plataforma")[0].pathname).toBe("/cadastros/governanca");
    expect(html).not.toContain('data-formulario-na-tela="true"');
    expect(html).not.toContain('data-janela="true"');
    expect(mocks.conferencia).not.toHaveBeenCalled();
    expect(mocks.exclusao).not.toHaveBeenCalled();
  });

  it("não força popup na central independente nem na visão de locação", async () => {
    for (const opcoes of [
      { base: "/unificacao", parametros: { dominio: "PAGAR", registro: "WIDESYS:PAGAR:teste_1", painel: "detalhe" } },
      { base: "/recebimentos", parametros: { visao: "locacao", dominio: "RECEBER", registro: "WIDESYS:RECEBER:teste_1", painel: "excluir" } },
    ]) {
      const html = renderToStaticMarkup(await OperacaoUnificada({ titulo: "Consulta", ...opcoes }));
      expect(html).not.toContain('data-janela="true"');
      expect(html).toContain("Abrir lançamento");
    }
    expect(mocks.conferencia).not.toHaveBeenCalled();
    expect(mocks.exclusao).not.toHaveBeenCalled();
  });

  it("nega a lista e os componentes do popup antes de consultar dados sem acesso", async () => {
    mocks.perfil.mockResolvedValue("CONTABILIDADE");
    await expect(OperacaoUnificada({ dominio: "PAGAR", titulo: "Financeiro", base: "/financeiro/contas-a-pagar", parametros: { registro: "WIDESYS:PAGAR:teste_1", painel: "detalhe" } })).rejects.toThrow("ACESSO_NEGADO");
    expect(mocks.listar).not.toHaveBeenCalled();
    expect(mocks.conferencia).not.toHaveBeenCalled();
    expect(mocks.exclusao).not.toHaveBeenCalled();
  });
});
