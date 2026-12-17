import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { copyFileSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { consultar, politicaAtual } from "./consulta";
import { painelDistribuicao } from "./distribuicao";
import { iniciais } from "./dominio";
import { executarContabilidade } from "./servico";

vi.mock("server-only", () => ({}));

const dir = mkdtempSync(join(tmpdir(), "brisa-distribuicao-"));
const modelo = join(dir, "modelo.db"), arquivo = join(dir, "teste.db");
const conectar = (nome: string) => new PrismaClient({ datasourceUrl: "file:" + nome.replaceAll("\\", "/") });
const cnpjs = { a: "11222333000181", b: "12345678000195" };
const captura = { capturadoEm: new Date("2026-10-10"), snapshotHash: "hash-qa", snapshot: "{}" };
let db: PrismaClient;

beforeAll(async () => {
  const base = conectar(modelo);
  try {
    await criarSchemaSinteticoDespesas(base);
    await base.usuario.createMany({ data: [
      { id: "admin", perfil: "ADMINISTRADOR", permissoesExtras: "[]" },
      { id: "contador", perfil: "CONTABILIDADE", permissoesExtras: '["contabilidade.editar","contabilidade.fechar"]' },
    ].map(u => ({ ...u, nome: u.id, usuario: u.id, acessoGlobal: true, senhaHash: "x" })) });
    for (const [id, cnpj] of Object.entries(cnpjs)) {
      await base.empresaContabil.create({ data: {
        id, nome: "Empresa " + id, cnpj, inicio: "2026-10", contas: { create: iniciais },
      } });
    }
    await base.acessoContabil.create({ data: { empresaId: "a", usuarioId: "contador" } });
    await base.empreendimento.createMany({ data: [{ id: "1", nome: "Torre Norte" }, { id: "2", nome: "Torre Sul" }] });
  } finally { await base.$disconnect(); }
}, 60000);
beforeEach(() => { copyFileSync(modelo, arquivo); db = conectar(arquivo); });
afterEach(async () => { await db.$disconnect(); unlinkSync(arquivo); });
afterAll(() => { unlinkSync(modelo); rmdirSync(dir); });

const ler = (empresa = "a", mes = "2026-10", usuario = "admin") =>
  db.$transaction(async tx => consultar(tx, await politicaAtual(tx, usuario), empresa, mes));

const titulo = (id: string, mes = "2026-10", categoria = "Manutenção LAURA CENTER") => ({
  ...captura, id, legadoId: id, ultimoItemId: "t" + id, natureza: "PAGAR", escopo: "TITULO_PAGAR",
  competencia: mes, vencimento: mes + "-10", planoContaRotulo: categoria,
  situacaoNormalizada: "PENDENTE", valorDevido: 18000, valorPago: 0, valorAberto: 18000,
});

async function tituloPago() {
  await db.tituloFinanceiroLegado.create({ data: {
    ...titulo("21"), situacaoNormalizada: "PAGO", valorPago: 18000, valorAberto: 0,
  } });
  await db.movimentoFinanceiroLegado.create({ data: {
    ...captura, legadoId: "22", ultimoItemId: "m22", dataMovimento: "2026-11-05", natureza: "SAIDA", valor: -18000,
  } });
  await db.baixaFinanceiraLegado.create({ data: {
    ...captura, legadoId: "23", ultimoItemId: "b23", tituloEscopo: "TITULO_PAGAR", tituloLegadoId: "21",
    movimentoLegadoId: "22", escopo: "BAIXA_PAGAR", natureza: "PAGAMENTO", dataPagamento: "2026-11-05",
    valor: 18000, forma: "PIX",
  } });
}

async function despesa(id: string, mes = "2026-10", centros = ["1"], categoria = "Reparos", tomador?: string) {
  await db.despesaDocumento.create({ data: {
    id, criadoManualBrisa: true, fornecedorNome: "Prestador de teste", numero: id, emissao: mes + "-05",
    competencia: mes, total: 12000, criadoPorId: "admin", atualizadoPorId: "admin", tomadorDocumento: tomador,
    categoriaRotulo: categoria, statusRateio: "CONFERIDO",
    rateios: { create: centros.map((empreendimentoId, i) => ({
      empreendimentoId, ordem: i + 1, descricao: "Serviço", valor: 12000 / centros.length,
    })) },
  } });
}

const painel = () => db.$transaction(tx => painelDistribuicao(tx), { timeout: 30000 });
const enviar = (campos: Record<string, string>, usuario = "admin") => {
  const form = new FormData();
  for (const [chave, valor] of Object.entries({ mes: "2026-10", empresa: "a", aba: "grupos", confirmar: "sim", ...campos })) {
    form.set(chave, valor);
  }
  return executarContabilidade(db, usuario, form);
};
const salvar = (versao: string, escolhas: { id: string; empresaId: string }[], usuario = "admin") =>
  enviar({ comando: "salvarRegras", versao, escolhas: JSON.stringify(escolhas) }, usuario);
async function vincularUnico() {
  const { versao, grupos } = await painel();
  expect(grupos).toHaveLength(1);
  await salvar(versao, [{ id: grupos[0].id, empresaId: "a" }]);
}

it("agrupa todas as competências e preserva o título e sua baixa em um só vínculo, sem gravar no Financeiro", async () => {
  await tituloPago();
  await db.tituloFinanceiroLegado.create({ data: titulo("24", "2026-12") });
  const { versao, grupos } = await painel();
  expect(grupos).toMatchObject([{ quantidade: 2 }]);
  const escolhas = [{ id: grupos[0].id, empresaId: "a" }];
  await salvar(versao, escolhas);
  await expect(salvar(versao, escolhas)).rejects.toThrow();
  expect((await painel()).grupos).toHaveLength(0);
  expect(await db.origemContabil.count()).toBe(2);
  const out = await ler(), nov = await ler("a", "2026-11");
  expect(out.fila).toMatchObject([{ tipo: "PAGAR", valor: 18000 }]);
  expect(nov.fila).toMatchObject([{ tipo: "SAIDA", grupo: out.fila[0].grupo, valor: 18000 }]);
  expect((await ler("a", "2026-12")).fila).toHaveLength(1);
  expect((await ler("b", "2026-12")).desta.size).toBe(0);
  expect(await db.tituloFinanceiroLegado.count()).toBe(2);
  expect(await db.movimentoFinanceiroLegado.findMany()).toMatchObject([{ valor: -18000 }]);
  expect(await db.baixaFinanceiraLegado.count()).toBe(1);
  expect(await db.lancamentoCaixa.count()).toBe(0);
  expect(await db.partidaContabil.count()).toBe(0);
});

it("uma única escolha distribui um lote de 1.513 títulos, acima do limite de seleção individual", async () => {
  const data = Array.from({ length: 1513 }, (_, n) => titulo(String(n + 1)));
  await db.tituloFinanceiroLegado.createMany({ data });
  const { versao, grupos } = await painel();
  expect(grupos).toMatchObject([{ quantidade: data.length }]);
  await salvar(versao, [{ id: grupos[0].id, empresaId: "a" }]);
  expect(await db.origemContabil.count({ where: { empresaId: "a" } })).toBe(data.length);
  expect(await db.tituloFinanceiroLegado.count()).toBe(data.length);
  expect((await painel()).grupos).toHaveLength(0);
}, 30000);

it("separa por empreendimento e categoria, e o contador recebe automaticamente os próximos itens do seu livro", async () => {
  await despesa("1");
  await despesa("2", "2026-10", ["2"]);
  await despesa("3", "2026-10", ["1"], "Limpeza");
  const { versao, grupos } = await painel();
  expect(grupos).toHaveLength(3);
  const reparos = grupos.filter(g => /reparos/i.test(g.categoria));
  expect(reparos).toHaveLength(2);
  await salvar(versao, reparos.map(g => ({ id: g.id, empresaId: /norte/i.test(g.empreendimento) ? "a" : "b" })));
  expect((await ler()).fila).toMatchObject([{ centro: "Torre Norte" }]);
  expect((await ler("b")).fila).toMatchObject([{ centro: "Torre Sul" }]);
  expect((await painel()).grupos).toMatchObject([{ categoria: expect.stringMatching(/limpeza/i) }]);

  await despesa("4", "2026-11");
  await despesa("5", "2026-11", ["2"]);
  const mes = "2026-11";
  for (let i = 0; i < 2; i++) {
    const e = await ler("a", mes, "contador");
    expect(e.fila).toMatchObject([{ centro: "Torre Norte", valor: 12000 }]);
    expect(e.distribuir).toHaveLength(0);
    await enviar({ comando: "classificar", mes, versao: e.versao, item: e.fila[0].id, debito: "5.02", credito: "2.01" }, "contador");
  }
  expect(await db.partidaContabil.findMany()).toMatchObject([{ empresaId: "a", valor: 12000 }]);
  expect(await db.origemContabil.count({ where: { empresaId: "a" } })).toBe(2);
  expect((await ler("b", mes)).fila).toMatchObject([{ centro: "Torre Sul" }]);
});

it("preserva a dúvida quando o tomador diverge ou a nota é rateada entre centros e mantém comissões em sigilo", async () => {
  await despesa("1");
  await vincularUnico();
  await despesa("2", "2026-11", ["1"], "Reparos", cnpjs.b);
  await despesa("3", "2026-11", ["1", "2"]);
  await despesa("4", "2026-11", ["1"], "Comissão de administração");
  const e = await ler("a", "2026-11");
  expect(e.fila).toHaveLength(0);
  expect(e.distribuir).toHaveLength(3);
  expect(new Set(e.distribuir.map(i => i.grupo)).size).toBe(2);
  expect((await ler("b", "2026-11")).fila).toHaveLength(0);
  const p = await painel();
  expect(p.excecoes.length).toBeGreaterThan(0);
  expect(JSON.stringify(p)).not.toMatch(/Comissão|Prestador de teste/);
});

it("separa a divergência de proprietário do Widesys mesmo quando existe regra da categoria", async () => {
  const categoria = "Despesa Diversas Brisa";
  await db.empresaContabil.update({ where: { id: "a" }, data: { nome: "Brisa QA" } });
  await db.pessoa.create({ data: {
    ...captura, legadoId: "200", nome: "Outra empresa", nomeNorm: "OUTRA EMPRESA", tipoPessoa: "JURIDICA",
    cpfCnpj: cnpjs.b, papeis: { create: { legadoId: "200", papel: "PROPRIETARIO", snapshot: "{}", snapshotHash: "qa" } },
  } });
  await db.tituloFinanceiroLegado.create({ data: titulo("1", "2026-10", categoria) });
  await vincularUnico();
  await db.tituloFinanceiroLegado.create({ data: {
    ...titulo("2", "2026-11", categoria), pessoaLegadoId: "200", contrapartePapelOrigem: "PROPRIETARIO",
  } });
  const p = await painel();
  expect(p.excecoes).toMatchObject([{ mes: "2026-11", quantidade: 1, referencia: "Widesys · Título #2" }]);
  expect((await ler("a", "2026-11")).distribuir).toMatchObject([{ referencia: "Widesys · Título #2" }]);
  expect(await db.origemContabil.count()).toBe(1);
});

it("recusa contador, escolhas conflitantes, confirmação ausente e prévia desatualizada sem salvar parte do lote", async () => {
  await despesa("1");
  const { versao, grupos } = await painel();
  const id = grupos[0].id;
  const escolhas = [{ id, empresaId: "a" }];
  await expect(salvar(versao, escolhas, "contador")).rejects.toThrow();
  await expect(salvar(versao, [...escolhas, { id, empresaId: "b" }])).rejects.toThrow();
  await expect(salvar(versao, [{ id, empresaId: "inexistente" }])).rejects.toThrow();
  await expect(enviar({ comando: "salvarRegras", versao, escolhas: JSON.stringify(escolhas), confirmar: "" })).rejects.toThrow();
  await despesa("2", "2026-11");
  await expect(salvar(versao, escolhas)).rejects.toThrow();
  expect((await painel()).regras).toHaveLength(0);
  expect(await db.origemContabil.count()).toBe(0);
  expect(await db.eventoContabil.count()).toBe(0);
});

it("recupera o plano do movimento avulso sem usar o histórico e não usa centro vazio como curinga", async () => {
  const mov = (id: string, planoContaRotulo: string) => ({
    ...captura, id, legadoId: id, ultimoItemId: "mov" + id, dataMovimento: "2026-10-12", natureza: "SAIDA",
    planoContaRotulo, descricao: "Texto privado", valor: -3000,
  });
  await db.movimentoFinanceiroLegado.createMany({data:[mov("1","- - Tarifa Banc&aacute;ria"),mov("2","- Tarifa Bancária")]});
  const p = await painel();
  expect(p.grupos).toMatchObject([{categoria:"Tarifa Bancária", empreendimento:"Sem empreendimento",quantidade:2}]);
  expect(JSON.stringify(p)).not.toContain("Texto privado");
  await vincularUnico();
  await db.movimentoFinanceiroLegado.create({data:mov("3","- TARIFA BANCARIA")});
  await despesa("4","2026-10",["1"],"Tarifa Bancária");
  expect((await ler()).fila).toHaveLength(3);
  expect((await painel()).grupos).toMatchObject([{empreendimento:"Torre Norte",quantidade:1}]);
});

it("usa o título como referência mesmo se a saída vier antes e não mistura categorias do mesmo prédio", async () => {
  await tituloPago();
  await db.movimentoFinanceiroLegado.updateMany({where:{legadoId:"22"},data:{dataMovimento:"2026-10-02"}});
  await db.baixaFinanceiraLegado.updateMany({data:{dataPagamento:"2026-10-02"}});
  await db.tituloFinanceiroLegado.create({data:titulo("25","2026-11","Limpeza Laura Center")});
  const p=await painel();
  expect(p.grupos).toHaveLength(2);
  expect(p.grupos.every(x=>x.pelaCategoria&&x.empreendimento==="Laura Center")).toBe(true);
  expect(p.grupos.flatMap(x=>x.exemplos)).toContain("Widesys · Título #21");
});

it("devolver à distribuição prevalece sobre a regra sem impedir que a próxima despesa siga para o livro", async () => {
  await despesa("1");
  await vincularUnico();
  const e = await ler();
  await enviar({ comando: "devolver", item: e.fila[0].id, versao: e.versao });
  await despesa("2");
  const atual = await ler();
  expect(atual.distribuir).toMatchObject([{ id: e.fila[0].id }]);
  expect(atual.fila).toHaveLength(1);
  expect(atual.fila[0].id).not.toBe(e.fila[0].id);
  await enviar({ comando: "atribuir", empresa: "b", versao: (await ler("b")).versao, item: e.fila[0].id });
  expect((await ler("b")).fila).toMatchObject([{ id: e.fila[0].id }]);
  expect((await ler()).fila).toHaveLength(1);
});

it("sem empreendimento nunca funciona como curinga e a regra não desloca um vínculo manual de outro CNPJ", async () => {
  await db.tituloFinanceiroLegado.create({ data: titulo("1", "2026-10", "Reparos") });
  const b = await ler("b");
  await enviar({ comando: "atribuir", empresa: "b", versao: b.versao, item: b.distribuir[0].id });
  await db.tituloFinanceiroLegado.create({ data: titulo("2", "2026-10", "Reparos") });
  await vincularUnico();
  await despesa("3");
  await db.tituloFinanceiroLegado.create({ data: titulo("4", "2026-10", "Reparos") });
  expect((await ler("b")).fila).toMatchObject([{ id: b.distribuir[0].id }]);
  const a = await ler();
  expect(a.fila).toHaveLength(2);
  expect(a.distribuir).toMatchObject([{ centro: "Torre Norte", categoria: "Reparos" }]);
});

it("desativa só para o futuro e conserva os lançamentos já distribuídos, inclusive os ainda sem classificação", async () => {
  await despesa("1");
  await vincularUnico();
  await despesa("2", "2026-11");
  const { regras, versao } = await painel();
  const acao = { comando: "desativarRegra", regra: regras[0].id, versao };
  await expect(enviar(acao, "contador")).rejects.toThrow();
  await enviar(acao);
  expect((await painel()).regras).toHaveLength(0);
  await despesa("3", "2026-12");
  const e = await ler("a", "2026-12");
  expect(e.desta.size).toBe(2);
  expect(e.distribuir).toHaveLength(1);
  expect(await db.origemContabil.count()).toBe(2);
});

it("não inclui retroativamente em mês fechado nem altera a fotografia do livro", async () => {
  await enviar({ comando: "fechar", versao: (await ler()).versao });
  const fotografia = await db.periodoContabil.findMany();
  await despesa("1", "2026-11");
  await vincularUnico();
  await despesa("2", "2026-10");
  const e = await ler();
  expect(e.fila).toHaveLength(0);
  expect(e.distribuicaoPendente).toBe("2026-10");
  expect(e.divergente).toBeUndefined();
  expect((await ler("a", "2026-11")).fila).toHaveLength(1);
  expect(await db.periodoContabil.findMany()).toEqual(fotografia);
});
