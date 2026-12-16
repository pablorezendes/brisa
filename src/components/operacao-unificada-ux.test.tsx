import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LinhaUnificada, ListaUnificada } from "@/lib/unificacao/tipos";

const mocks = vi.hoisted(() => ({ perfil: vi.fn(), acesso: vi.fn(), listar: vi.fn(), detalhe: vi.fn(), pagina: vi.fn(), permissao: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/autorizacao", () => ({ perfilAtual: mocks.perfil }));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso, exigirPaginaAcesso: mocks.pagina, exigirPermissaoAcesso: mocks.permissao }));
vi.mock("@/lib/consultas/unificacao", () => ({ listarUnificados: mocks.listar, listarTitulosFinanceiros: mocks.listar, detalheUnificado: mocks.detalhe }));
vi.mock("@/app/(app)/unificacao/actions", () => ({ sincronizarUnificacao: vi.fn(), sincronizarUnificacaoNaTela: vi.fn(), resolverUnificacao: vi.fn() }));
vi.mock("@/app/(app)/unificacao/conferencia-lote-actions", () => ({ prepararConferenciaSelecionados: vi.fn(), conferirTitulosSelecionados: vi.fn() }));
vi.mock("@/components/acao-autorizada", () => ({ AcaoAutorizada: () => null, podeExibirAcao: () => false }));
vi.mock("@/components/excluir-registro-link", () => ({ ExcluirRegistroLink: () => null, ExcluirUnificadoLink: ({ registro }: { registro: Pick<LinhaUnificada, "chave"> }) => <span data-revisao-exclusao={registro.chave}>Excluir da plataforma</span> }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("ACESSO_NEGADO"); }, useRouter: () => ({ replace: vi.fn() }) }));

import { EstadoUnificado, OperacaoUnificada, OrigensUnificadas } from "./operacao-unificada";
import { explicarConsolidacao } from "./situacao-consolidacao";
import AntigaCentral from "@/app/(app)/unificacao/page";
import PaginaDetalhe from "@/app/(app)/unificacao/[chave]/page";

function registro(extras: Partial<LinhaUnificada> = {}): LinhaUnificada {
  return { chave: "BRISA:RECEBER:r1", dominio: "RECEBER", origem: "BRISA", origemId: "r1", titulo: "Registro de teste", descricao: "Contrato de teste", href: null, hash: "hash", qualidade: "OK", motivos: [], campos: {}, nomeNorm: "REGISTRO", estado: "ATIVO", origens: ["BRISA"], fontes: ["BRISA:RECEBER:r1"], versao: 1, candidatos: [], avisos: [], contabiliza: true, divergencias: [], ...extras };
}
function lista(): ListaUnificada {
  return { itens: [registro()], total: 26, pagina: 1, paginas: 2, porPagina: 25, sincronizado: true,
    resumo: { ativos: 1, pendentes: 1, vinculados: 0, quarentena: 0, devido: 100, pago: 0, aberto: 100, devidoPendente: 100, pagoPendente: 0, abertoPendente: 100, entradas: 0, saidas: 0, vencidos: 0, valorVencido: 0 } };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.perfil.mockResolvedValue("ADMINISTRADOR");
  mocks.acesso.mockResolvedValue({ usuarioId: "teste", perfil: "ADMINISTRADOR", ativo: true, global: true, regras: [], permissoes: ["cadastros.sensiveis", "governanca.editar", "unificacao.ver"] });
  mocks.listar.mockResolvedValue(lista());
});

describe("origem e situação são informações diferentes", () => {
  it("mostra o efeito de um registro do Widesys e sinaliza vínculos pendentes", () => {
    const ativo = registro({ origem: "WIDESYS", conferidoNaOrigem: true, conferidoPorRegra: true });
    expect(renderToStaticMarkup(<EstadoUnificado item={ativo} />)).toContain(">Incluído nos totais<");
    expect(explicarConsolidacao(ativo)).toContain("Incluído uma única vez");
    const cruzamento = registro({ origem: "WIDESYS", conferidoNaOrigem: true, estado: "PENDENTE", contabiliza: false });
    expect(renderToStaticMarkup(<EstadoUnificado item={cruzamento} />)).toContain("Vínculo a revisar");
    expect(explicarConsolidacao(cruzamento)).toContain("Ainda fora dos totais");
  });
  it("não chama um registro Brisa de manual nem de planilha sem evidência", () => {
    const html = renderToStaticMarkup(<OrigensUnificadas origens={["BRISA"]} />);
    expect(html).toContain(">Brisa<");
    expect(html).not.toContain("Manual");
    expect(html).not.toContain("Excel");
  });
  it("exibe apenas Brisa e Widesys para um grupo com origem de carga antiga", () => {
    const html = renderToStaticMarkup(<OrigensUnificadas origens={["PLANILHA", "WIDESYS", "BRISA"]} />);
    expect(html.match(/>Brisa</g)).toHaveLength(1);
    expect(html).not.toMatch(/planilha|excel/i);
    expect(html).toContain("Widesys");
  });
  it("identifica nota cadastrada manualmente sem chamá-la de planilha ou origem desconhecida", () => {
    const html = renderToStaticMarkup(<OrigensUnificadas origens={["MANUAL"]} />);
    expect(html).toContain("Cadastro manual Brisa");
    expect(html).not.toContain("origem a confirmar");
    expect(html).not.toContain("Excel");
  });
  it("ATIVO financeiro não declara auditoria concluída e cadastro não declara efeito financeiro", () => {
    expect(renderToStaticMarkup(<EstadoUnificado item={registro()} />)).toContain("Incluído automaticamente");
    expect(renderToStaticMarkup(<EstadoUnificado item={registro({ dominio: "PESSOA" })} />)).toContain("Disponível");
    expect(explicarConsolidacao(registro())).toContain("Ainda não foi conferido manualmente");
    expect(explicarConsolidacao(registro({ cancelado: true, contabiliza: false }))).toContain("Não entra nos totais");
    expect(explicarConsolidacao(registro({ estado: "VINCULADO", contabiliza: false }))).toContain("Não soma novamente");
    expect(explicarConsolidacao(registro({ estado: "PENDENTE", contabiliza: false }))).toContain("Fora dos totais");
  });
  it("descarta filtros antigos de origem e duplicidade e preserva período e paginação", async () => {
    const html = renderToStaticMarkup(await OperacaoUnificada({ titulo: "A receber", base: "/recebimentos", dominio: "RECEBER", parametros: { estado: "PENDENTE", origem: "PLANILHA", q: "teste", mes: "2026-06", vencidos: "1" } }));
    expect(mocks.listar).toHaveBeenCalledWith(expect.objectContaining({ origem: undefined, estado: undefined, dominio: "RECEBER", q: "teste", mes: "2026-06", vencidos: true }));
    expect(html).not.toContain('name="origem"');
    expect(html).not.toContain("Possíveis duplicatas");
    expect(html).not.toContain("Reanalisar correspondências");
    const proxima = html.match(/<a\b[^>]*href="([^"]+)"[^>]*>Próxima<\/a>/)?.[1];
    expect(proxima).not.toContain("origem=PLANILHA");
    expect(proxima).toContain("mes=2026-06");
    expect(proxima).toContain("pagina=2");
    expect(html).toContain('<option value="QUARENTENA">');
  });
  it("não consulta a lista quando o perfil não pode acessar dados globais", async () => {
    mocks.perfil.mockResolvedValue("CONTABILIDADE");
    await expect(OperacaoUnificada({ titulo: "Teste", base: "/unificacao" })).rejects.toThrow("ACESSO_NEGADO");
    expect(mocks.listar).not.toHaveBeenCalled();
  });
  it("Pessoas e empresas ignora links de origem arquivada e omite a opção no seletor", async () => {
    const dados = lista();
    dados.itens = [registro({ dominio: "PESSOA", chave: "BRISA:PESSOA:r1", origens: ["PLANILHA"] })];
    mocks.listar.mockResolvedValue(dados);
    const html = renderToStaticMarkup(await OperacaoUnificada({ titulo: "Pessoas e empresas", base: "/cadastros/pessoas", dominio: "PESSOA", parametros: { origem: "PLANILHA" } }));
    expect(mocks.listar).toHaveBeenCalledWith(expect.objectContaining({ origem: undefined, dominio: "PESSOA" }));
    expect(html).toContain('name="origem"');
    expect(html).toContain(">Brisa<");
    expect(html).not.toMatch(/planilha|excel/i);
  });
  it("redireciona o endereço da antiga central para a base de cadastros, mantendo as permissões", async () => {
    await expect(AntigaCentral()).rejects.toThrow("REDIRECT:/cadastros/base-unificada");
    expect(mocks.pagina).toHaveBeenCalledWith("/unificacao");
    expect(mocks.permissao).toHaveBeenCalledWith("cadastros.sensiveis", { global: true });
    expect(mocks.listar).not.toHaveBeenCalled();
  });
  it("mantém a consulta cadastral e a exclusão sem oferecer comparação ou decisões", async () => {
    const pessoa = registro({ dominio: "PESSOA", chave: "WIDESYS:PESSOA:1", origem: "WIDESYS", origens: ["WIDESYS"], estado: "PENDENTE", conferidoNaOrigem: true, campos: { nome: { rotulo: "Nome", valor: "Exemplo" }, taxa: { rotulo: "Restrito", valor: "SEGREDO" } } });
    mocks.listar.mockResolvedValue({ ...lista(), sincronizado: false, itens: [pessoa] });
    mocks.detalhe.mockResolvedValue({ registro: pessoa, fontes: [pessoa], candidatos: [], historico: [], baixas: [] });
    const listaHtml = renderToStaticMarkup(await OperacaoUnificada({ titulo: "Pessoas", base: "/cadastros/pessoas", dominio: "PESSOA" }));
    expect(listaHtml).toContain("Ver detalhes");
    expect(listaHtml).not.toMatch(/Revisar e resolver|Reanalisar|Resolver duplicidades|Decisões a revisar|precisam de conferência|Vínculo a revisar/);
    const detalhe = renderToStaticMarkup(await PaginaDetalhe({ params: Promise.resolve({ chave: pessoa.chave }), searchParams: Promise.resolve({ buscarDestino: "outro" }) }));
    expect(mocks.detalhe).toHaveBeenCalledWith(pessoa.chave, "");
    expect(detalhe).toContain("Exemplo");
    expect(detalhe).toContain("Excluir da plataforma");
    expect(detalhe).not.toMatch(/SEGREDO|Comparar|justificativa|Qual decisão tomar/);
  });
  it("mostra a origem e a inclusão do título do Widesys sem indicar conferência manual", async () => {
    mocks.acesso.mockResolvedValue({ usuarioId: "teste", perfil: "FINANCEIRO", ativo: true, global: true, regras: [], permissoes: ["financeiro.ver", "unificacao.ver", "cadastros.sensiveis"] });
    const dados = lista();
    dados.itens[0] = registro({ origem: "WIDESYS", chave: "WIDESYS:RECEBER:1", origens: ["WIDESYS"], conferidoNaOrigem: true, conferidoPorRegra: true });
    mocks.listar.mockResolvedValue(dados);
    const html = renderToStaticMarkup(await OperacaoUnificada({ titulo: "A receber", base: "/recebimentos", dominio: "RECEBER" }));
    expect(html).not.toMatch(/<button[^>]*>Conferir(?:ido)?<\/button>/);
    expect(html).toContain("Ver detalhes");
    expect(html).toContain(">Widesys<");
    expect(html).toContain(">Incluído nos totais<");
    expect(html).not.toContain(">Conferido<");
    expect(html).not.toContain("Entenda a situação");
  });
  it("mantém a inconsistência do Widesys identificada e permite consultar seus detalhes", async () => {
    const dados = lista();
    dados.itens[0] = registro({ origem: "WIDESYS", chave: "WIDESYS:RECEBER:1", origens: ["WIDESYS"], estado: "QUARENTENA", contabiliza: false });
    mocks.listar.mockResolvedValue(dados);
    const html = renderToStaticMarkup(await OperacaoUnificada({ titulo: "A receber", base: "/recebimentos", dominio: "RECEBER" }));
    expect(html).toContain("Ver detalhes");
    expect(html).toContain("Dado inconsistente");
    expect(html).toContain("Este registro está fora dos totais");
    expect(html).not.toContain("Revisar e resolver");
  });
  it.each(["PAGAR", "RECEBER"] as const)("conserva exclusão administrativa sem conferência em lote em %s", async dominio => {
    const dados = lista();
    dados.itens[0] = registro({ dominio, origem: "WIDESYS", chave: `WIDESYS:${dominio}:1`, origens: ["WIDESYS"] });
    mocks.listar.mockResolvedValue(dados);
    const base = dominio === "PAGAR" ? "/financeiro/contas-a-pagar" : "/recebimentos";
    const html = renderToStaticMarkup(await OperacaoUnificada({ titulo: "Financeiro", base, dominio }));
    expect(html).not.toContain("Marcar selecionados como conferidos");
    expect(html).toContain("Selecionar todos os registros desta página");
    expect(html).toContain("Excluir selecionados");
    expect(html).not.toContain("Nova despesa");
  });
  it("detalhe financeiro omite evidência de planilha, comparação e campos de comissão", async () => {
    const principal = registro({ chave: "WIDESYS:RECEBER:1", origem: "WIDESYS", origens: ["WIDESYS"], campos: { pessoa: { rotulo: "Pessoa", valor: "Pessoa permitida" }, taxa: { rotulo: "Taxa reservada", valor: "SEGREDO_TAXA" }, administracao: { rotulo: "Administração", valor: "SEGREDO_ADMINISTRACAO" } } });
    const planilha = registro({ chave: "BRISA:RECEBER:planilha", proveniencia: { arquivo: "fixture.xlsx", aba: "Plan1", linha: 12 } });
    mocks.detalhe.mockResolvedValue({ registro: principal, fontes: [principal, planilha], candidatos: [], historico: [], baixas: [] });
    const html = renderToStaticMarkup(await PaginaDetalhe({ params: Promise.resolve({ chave: encodeURIComponent(principal.chave) }), searchParams: Promise.resolve({ buscarDestino: "fixture" }) }));
    expect(mocks.detalhe).toHaveBeenCalledWith(principal.chave, "");
    expect(html).toContain("Pessoa permitida");
    expect(html).toContain('data-revisao-exclusao="WIDESYS:RECEBER:1"');
    expect(html).not.toMatch(/fixture\.xlsx|Comparar lado a lado|SEGREDO_TAXA|SEGREDO_ADMINISTRACAO|name="justificativa"/);
  });
});

describe("baixa na lista de contas a receber", () => {
  const permissoesBaixa = ["recebimentos.editar", "caixa.editar", "pagamentos.conciliar"];
  const manual = registro({ proveniencia: { tipo: "CADASTRO_MANUAL" }, lancamentoManual: true, origens: ["MANUAL"], valor: 10000, pago: 2000, aberto: 8000 });
  const widesys = registro({ chave: "WIDESYS:RECEBER:w1", origem: "WIDESYS", origemId: "w1", origens: ["WIDESYS"], valor: 8000, pago: 0, aberto: 8000 });
  const tela = { titulo: "A receber", base: "/recebimentos", dominio: "RECEBER" as const };

  function permitirBaixa(permissoes = permissoesBaixa) {
    mocks.perfil.mockResolvedValue("FINANCEIRO");
    mocks.acesso.mockResolvedValue({ usuarioId: "teste", perfil: "FINANCEIRO", ativo: true, global: true, regras: [], permissoes: ["financeiro.ver", "unificacao.ver", "cadastros.sensiveis", ...permissoes] });
  }

  it("abre o formulário de baixa da conta manual pela própria lista e conserva os filtros", async () => {
    permitirBaixa();
    const conta = { ...manual, campos: { pessoa: { rotulo: "Contraparte", valor: "Pessoa da conta manual" } } };
    mocks.listar.mockResolvedValue({ ...lista(), itens: [conta] });
    mocks.detalhe.mockResolvedValue({ registro: conta, fontes: [conta], candidatos: [], historico: [], baixas: [] });
    const filtros = { q: "aluguel", mes: "2026-11", pagina: "2", porPagina: "50" };
    const html = renderToStaticMarkup(await OperacaoUnificada({ ...tela, parametros: filtros }));
    const link = html.match(/<a\b[^>]*href="([^"]+)"[^>]*>Dar baixa<\/a>/)?.[1];
    expect(link).toBeDefined();
    const destino = new URL(link!.replaceAll("&amp;", "&"), "https://brisa.local");
    expect(destino.pathname).toBe("/recebimentos");
    expect(Object.fromEntries(destino.searchParams)).toEqual({ ...filtros, registro: conta.chave, painel: "baixa" });

    const aberto = renderToStaticMarkup(await OperacaoUnificada({ ...tela, parametros: Object.fromEntries(destino.searchParams) }));
    const dialogo = aberto.match(/<dialog\b[\s\S]*?<\/dialog>/)?.[0];
    expect(dialogo).toBeDefined();
    expect(dialogo).toContain('name="valor"');
    expect(dialogo).toContain('name="dataPagamento"');
    expect(dialogo).toContain('name="via"');
    expect(dialogo).toContain(">Confirmar recebimento<");
    expect(dialogo!.indexOf("Confirmar recebimento")).toBeLessThan(dialogo!.indexOf("Pessoa da conta manual"));
  });

  it("abre a baixa no Brisa para o título Widesys e mostra o histórico das duas origens", async () => {
    permitirBaixa();
    const baixas = [
      registro({ chave: "WIDESYS:BAIXA_RECEBER:antiga", dominio: "BAIXA_RECEBER", origem: "WIDESYS", data: "2026-11-01", descricao: "Recebimento de outubro", valor: 6000 }),
      registro({ chave: "BRISA:BAIXA_RECEBER:local", dominio: "BAIXA_RECEBER", lancamentoManual: true, data: "2026-11-07", descricao: "Recebimento por Pix", valor: 2000 }),
    ];
    mocks.listar.mockResolvedValue({ ...lista(), itens: [widesys] });
    mocks.detalhe.mockResolvedValue({ registro: { ...widesys, avisos: ["BAIXA_ORIGEM_APOS_BRISA"] }, fontes: [widesys], candidatos: [], historico: [], baixas });
    const html = renderToStaticMarkup(await OperacaoUnificada({ ...tela, parametros: { registro: widesys.chave, painel: "baixa" } }));
    expect(html).toMatch(/<a\b[^>]*href="[^"]*registro=WIDESYS%3ARECEBER%3Aw1[^>]*painel=baixa[^>]*>Dar baixa<\/a>/);
    const dialogo = html.match(/<dialog\b[\s\S]*?<\/dialog>/)?.[0];
    expect(dialogo).toBeDefined();
    expect(dialogo).toContain(">Confirmar recebimento<");
    expect(dialogo).toContain('name="valor"');
    expect(dialogo).toContain('name="dataPagamento"');
    expect(dialogo).toContain('name="via"');
    expect(dialogo).toContain("A partir da primeira baixa no Brisa");
    expect(dialogo!.indexOf("Confira a divergência entre o Widesys e as baixas")).toBeGreaterThanOrEqual(0);
    expect(dialogo!.indexOf("Confira a divergência entre o Widesys e as baixas")).toBeLessThan(dialogo!.indexOf("Confirmar recebimento"));
    expect(dialogo).toContain("Recebimentos registrados");
    expect(dialogo).toContain("Recebimento de outubro · Widesys");
    expect(dialogo).toContain("Recebimento por Pix · Brisa");
  });

  it.each([
    { descricao: "quitada", conta: { ...manual, aberto: 0, pago: 10000 }, permissoes: permissoesBaixa },
    { descricao: "cancelada", conta: { ...manual, cancelado: true, contabiliza: false }, permissoes: permissoesBaixa },
    { descricao: "Widesys quitada", conta: { ...widesys, aberto: 0, pago: 8000 }, permissoes: permissoesBaixa },
    { descricao: "Widesys cancelada", conta: { ...widesys, cancelado: true, contabiliza: false }, permissoes: permissoesBaixa },
    { descricao: "Widesys inconsistente", conta: { ...widesys, estado: "QUARENTENA" as const, contabiliza: false }, permissoes: permissoesBaixa },
    ...permissoesBaixa.map(acao => ({ descricao: `sem ${acao}`, conta: manual, permissoes: permissoesBaixa.filter(permissao => permissao !== acao) })),
    ...permissoesBaixa.map(acao => ({ descricao: `Widesys sem ${acao}`, conta: widesys, permissoes: permissoesBaixa.filter(permissao => permissao !== acao) })),
  ])("omite a baixa manual da conta $descricao mesmo com a janela solicitada por URL", async ({ conta, permissoes }) => {
    permitirBaixa(permissoes);
    mocks.listar.mockResolvedValue({ ...lista(), itens: [conta] });
    mocks.detalhe.mockResolvedValue({ registro: conta, fontes: [conta], candidatos: [], historico: [], baixas: [] });
    const html = renderToStaticMarkup(await OperacaoUnificada({ ...tela, parametros: { registro: conta.chave, painel: "baixa" } }));
    expect(html).not.toMatch(/<a\b[^>]*>Dar baixa<\/a>/);
    expect(html).not.toContain(">Confirmar recebimento<");
  });

  it("bloqueia o acesso ao painel de baixa para uma carteira restrita", async () => {
    permitirBaixa();
    const acesso = await mocks.acesso();
    mocks.acesso.mockResolvedValue({ ...acesso, regras: [{ efeito: "BLOQUEAR", tipo: "EMPREENDIMENTO", recursoId: "carteira-restrita" }] });
    await expect(OperacaoUnificada({ ...tela, parametros: { registro: manual.chave, painel: "baixa" } })).rejects.toThrow("ACESSO_NEGADO");
    expect(mocks.detalhe).not.toHaveBeenCalled();
  });
});

describe("Pagamento direto de contas do Widesys", () => {
  const tela = { titulo: "A pagar", base: "/financeiro/contas-a-pagar", dominio: "PAGAR" } as const;
  const acesso = { usuarioId: "teste", perfil: "FINANCEIRO", ativo: true, global: true, regras: [],
    permissoes: ["cadastros.sensiveis", "financeiro.ver", "despesas.ver", "despesas.editar", "caixa.ver", "caixa.editar"] };
  const titulo = registro({ chave: "WIDESYS:PAGAR:p1", dominio: "PAGAR", origem: "WIDESYS", origemId: "p1", aberto: 1300 });
  it("preserva os filtros e oferece pagamento sem exigir acesso à tela de unificação", async () => {
    mocks.listar.mockResolvedValue({ ...lista(), itens: [titulo] });
    mocks.acesso.mockResolvedValue(acesso);
    const html = renderToStaticMarkup(await OperacaoUnificada({ ...tela, parametros: { q: "QA", situacao: "aberto", registro: titulo.chave, painel: "pagamento" } }));
    expect(html).toContain("q=QA&amp;situacao=aberto&amp;registro=WIDESYS%3APAGAR%3Ap1&amp;painel=pagamento");
    expect(html).toContain("Já lancei esta saída no caixa");
    expect(html).toContain("Confirmar pagamento");
    expect(mocks.detalhe).not.toHaveBeenCalled();
  });
  it("não oferece baixa para contas quitadas, canceladas, restritas, divergentes ou sem permissão", async () => {
    mocks.acesso.mockResolvedValue(acesso);
    for (const caso of [{ aberto: 0 }, { cancelado: true }, { restrito: true }, { avisos: ["BAIXA_ORIGEM_APOS_BRISA"] }, { contabiliza: false }]) {
      mocks.listar.mockResolvedValue({ ...lista(), itens: [{ ...titulo, ...caso }] });
      const html = renderToStaticMarkup(await OperacaoUnificada(tela));
      expect(html).not.toContain("painel=pagamento");
    }
    mocks.acesso.mockResolvedValue({ ...acesso, permissoes: ["financeiro.ver", "despesas.ver", "cadastros.sensiveis"] });
    mocks.listar.mockResolvedValue({ ...lista(), itens: [titulo] });
    const html = renderToStaticMarkup(await OperacaoUnificada({ ...tela, parametros: { registro: titulo.chave, painel: "pagamento" } }));
    expect(html).not.toContain("Confirmar pagamento");
  });
});
