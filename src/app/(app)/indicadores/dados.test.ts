import { beforeEach, describe, expect, it, vi } from "vitest";
import { parsePeriodoExato } from "@/lib/dominio/periodo";
import type { LinhaUnificada } from "@/lib/unificacao/tipos";

const mocks = vi.hoisted(() => ({ acesso: vi.fn(), operacao: vi.fn(), carteira: vi.fn(), ativos: vi.fn(), contratos: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso, exigirPermissaoAcesso: vi.fn() }));
vi.mock("@/lib/consultas/operacao-na-requisicao", () => ({ operacaoNaRequisicao: mocks.operacao }));
vi.mock("@/lib/relatorios/carteira-dados", () => ({ lerCarteira: mocks.carteira }));
vi.mock("@/lib/db", () => ({ prisma: { contratoLegado: { findMany: mocks.contratos } } }));
vi.mock("@/lib/comissoes/regras", () => ({ empreendimentosAtivos: mocks.ativos }));
vi.mock("@/lib/autorizacao", () => ({ perfilAtual: vi.fn(), perfilPodeVerComissoes: (p: string) => p === "ADMINISTRADOR" }));
import { consultarIndicadores } from "./dados";

const acesso = {
  ativo: true, global: true, regras: [], perfil: "ADMINISTRADOR",
  permissoes: ["painel.ver", "caixa.ver", "financeiro.ver", "cadastros.ver", "carteira.ver", "contratos.ver", "comissoes.ver"],
};
function linha(chave: string, extra: Partial<LinhaUnificada> = {}): LinhaUnificada {
  return {
    chave, dominio: "RECEBER", origem: "WIDESYS", origemId: chave, titulo: "Cliente sigiloso", descricao: "Dados privados",
    href: null, hash: chave, qualidade: "OK", motivos: [], campos: {}, nomeNorm: "", estado: "ATIVO", origens: ["WIDESYS"],
    fontes: [chave], versao: 1, candidatos: [], avisos: [], contabiliza: true, divergencias: [],
    competencia: "2026-06", vencimento: "2026-06-12", valor: 8000, pago: 6500, aberto: 1500, ...extra,
  };
}
async function consultar(linhas: LinhaUnificada[], de = "2026-06-05", ate = "2026-07-02") {
  mocks.operacao.mockResolvedValue({ fontes: linhas, linhas, decisoes: [] });
  const itens = await consultarIndicadores(parsePeriodoExato(de, ate)!, "2026-07-15");
  return Object.fromEntries(itens.map(item => [item.id, item]));
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.acesso.mockResolvedValue(acesso);
  mocks.ativos.mockResolvedValue([]);
  mocks.contratos.mockResolvedValue([]);
  mocks.carteira.mockResolvedValue({ inventario: [], locacoes: [] });
});

describe("indicadores para apresentação aos sócios", () => {
  it("usa só os dias selecionados, sem somar baixas, transferências, cópias e cargas arquivadas", async () => {
    const itens = await consultar([
      linha("receber"), linha("copia", { contabiliza: false }), linha("antiga", { origem: "BRISA" }),
      linha("manual", { origem: "BRISA", lancamentoManual: true, vencimento: "2026-07-02" }),
      linha("anterior", { vencimento: "2026-06-04" }), linha("posterior", { vencimento: "2026-07-03" }),
      linha("baixa", { dominio: "BAIXA_RECEBER", tituloChave: "receber" }),
      linha("pagar", { dominio: "PAGAR", vencimento: "2026-06-05" }),
      linha("entrada", { dominio: "MOVIMENTO", natureza: "ENTRADA", data: "2026-06-05", valor: 6500 }),
      linha("saida", { dominio: "MOVIMENTO", natureza: "SAIDA", data: "2026-07-02", valor: 7500 }),
      linha("transferencia", { dominio: "MOVIMENTO", natureza: "TRANSFERENCIA" }),
    ]);
    expect(itens.fluxo.pontos.map(p => p.valores)).toEqual([[6500, 0], [0, 7500]]);
    expect(itens.saldo.pontos.map(p => p.valores)).toEqual([[6500], [-1000]]);
    expect(itens.fluxo.destaques[0].valor).toBe(-1000);
    expect(itens.recebimentos.destaques.map(d => d.valor)).toEqual([13000, 16000, 81.25]);
    expect(itens.pagamentos.destaques.map(d => d.valor)).toEqual([6500, 8000, 1500]);
    expect(itens.titulos.destaques.map(d => d.valor)).toEqual([3, 2, 1]);
    expect(itens.ticket.destaques[0].valor).toBe(6500);
    expect(mocks.operacao).toHaveBeenCalledTimes(1);
    expect(mocks.carteira).toHaveBeenCalledTimes(1);
  });

  it("exclui rubricas reservadas e os movimentos ligados a elas mesmo com acesso administrativo", async () => {
    const itens = await consultar([
      linha("receber"), linha("privada", { dominio: "PAGAR", restrito: true }),
      linha("legada", { dominio: "PAGAR", campos: { plano: { rotulo: "Plano", valor: "Comissão" } } }),
      linha("caixa", { dominio: "MOVIMENTO", natureza: "SAIDA", tituloChave: "legada" }),
    ]);
    expect(itens.recebimentos.destaques[0].valor).toBe(6500);
    expect(itens.pagamentos.vazio).toBe(true);
    expect(itens.fluxo.vazio).toBe(true);
    expect(JSON.stringify(itens)).not.toMatch(/Cliente sigiloso|Dados privados|Comissão|legada|privada/);
  });

  it("separa o saldo realmente vencido do que vence hoje ou não tem data", async () => {
    const itens = await consultar([
      linha("vencido"), linha("hoje", { vencimento: "2026-07-15" }), linha("sem", { vencimento: null }),
      linha("despesa", { dominio: "PAGAR" }), linha("futura", { dominio: "PAGAR", vencimento: "2026-07-16" }),
    ], "2026-06-01", "2026-07-31");
    expect(itens.atrasos.pontos.map(p => p.valores[0])).toEqual([0, 1500, 0, 0]);
    expect(itens.recebiveis.pontos.map(p => p.valores[0])).toEqual([19500, 1500, 3000]);
    expect(itens.obrigacoes.pontos.map(p => p.valores[0])).toEqual([13000, 1500, 1500]);
    expect(itens.pendencias.destaques.map(d => d.valor)).toEqual([1500, 4500, 3000]);
  });

  it("agrupa até seis fatias preservando a soma e explicita os recebimentos sem vínculo", async () => {
    const linhas = Array.from({ length: 7 }, (_, i) => [
      linha("imovel" + i, { dominio: "IMOVEL", campos: { empreendimento: { rotulo: "Nome", valor: "Grupo " + i } } }),
      linha("conta" + i, { imovelChave: "imovel" + i }),
    ]).flat();
    const { empreendimentos } = await consultar([...linhas, linha("avulsa")]);
    expect(empreendimentos.pontos).toHaveLength(6);
    expect(empreendimentos.pontos.at(-1)).toEqual({ nome: "Outros", valores: [13000] });
    expect(empreendimentos.destaques.map(d => d.valor)).toEqual([45500, 7, 6500]);
  });

  it("usa apenas planos inequívocos para complementar imóveis sem grupo, sem repetir o título", async () => {
    mocks.ativos.mockResolvedValue([{ id: "a", nome: "ALFA" }, { id: "b", nome: "BETA" }, { id: "p", nome: "PIO XII" }]);
    mocks.contratos.mockResolvedValue([{id: "c", snapshot: JSON.stringify({campos: {planoconta_catid_rotulo: ["Aluguel ALFA"]}})}]);
    const titulo = (id: string, plano: string) => linha(id, { imovelChave: "ap", contratoChave: "WIDESYS:CONTRATO:c",
      campos: { plano: { rotulo: "Plano", valor: plano } } });
    const itens = await consultar([
      linha("ap", { dominio: "IMOVEL", campos: { nome: { rotulo: "Imóvel", valor: "AP 101" } } }),
      titulo("valido", "Aluguel ALFA"), titulo("divergente", "Aluguel BETA"),
      { ...titulo("incerto", "Aluguel PIO XII"), contratoChave: null },
      { ...titulo("copia", "Aluguel ALFA"), contabiliza: false },
      { ...titulo("explicito", "Aluguel ALFA"), imovelChave: "comGrupo" },
      linha("comGrupo", { dominio: "IMOVEL", campos: { empreendimento: { rotulo: "Grupo", valor: "BETA" } } }),
    ]);
    expect(itens.empreendimentos.pontos).toEqual([{ nome: "ALFA", valores: [6500] }, { nome: "BETA", valores: [6500] }]);
    expect(itens.empreendimentos.destaques.map(d => d.valor)).toEqual([13000, 2, 13000]);
    expect(itens.recebimentos.destaques[0].valor).toBe(26000);
  });

  it("conta cada imóvel uma vez e identifica a carteira como posição atual", async () => {
    mocks.carteira.mockResolvedValue({
      inventario: [{ contratos: 2, tipo: "Casa" }, { contratos: 0, tipo: "Sala" }],
      locacoes: [{ vigente: true, fim: "2026-08-14" }, { vigente: true, fim: null }, { vigente: false }],
    });
    const itens = await consultar([]);
    expect(itens.ocupacao.destaques.map(d => d.valor)).toEqual([50, 1, 1]);
    expect(itens.ocupacao.periodo).toContain("15/07/2026");
    expect(itens.contratos.pontos.map(p => p.valores[0])).toEqual([1, 0, 0, 0, 1]);
    expect(itens.imoveis.destaques.map(d => d.valor)).toEqual([2, 2, 0]);
  });

  it("acomoda mês e dia únicos e preserva taxas sem base como ausentes", async () => {
    const itens = await consultar([linha("a")], "2026-06-01", "2026-06-30");
    expect(Object.keys(itens)).toHaveLength(15);
    for (const item of Object.values(itens)) {
      expect(item.formatos).toContain("tabela");
      expect(item.destaques).toHaveLength(3);
      expect(item.pontos.every(p => p.valores.length === item.series.length)).toBe(true);
    }
    expect(itens.taxa.pontos.map(p => p.valores[0])).toEqual([null, 81.25, null, null, null]);
    const dia = await consultar([linha("a")], "2026-06-12", "2026-06-12");
    expect(dia.recebimentos.formatos).toEqual(["colunas", "tabela"]);
    expect(dia.recebimentos.pontos).toEqual([{ nome: "12", valores: [8000, 6500] }]);
  });

  it("bloqueia a base global para carteiras limitadas e respeita permissões por módulo", async () => {
    mocks.acesso.mockResolvedValueOnce({ ...acesso, global: false });
    expect(await consultar([])).toEqual({});
    expect(mocks.operacao).not.toHaveBeenCalled();
    mocks.acesso.mockResolvedValueOnce({ ...acesso, permissoes: ["painel.ver", "caixa.ver"] });
    expect(Object.keys(await consultar([]))).toEqual(["fluxo", "saldo"]);
    expect(mocks.carteira).not.toHaveBeenCalled();
  });
});
