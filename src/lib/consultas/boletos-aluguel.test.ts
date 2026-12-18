import { PrismaClient } from "@prisma/client";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";
import { filaBoletosAluguel } from "./boletos-aluguel";
import { emitirBoleto } from "@/app/(app)/financeiro/boletos/actions";

const simulacao = vi.hoisted(() => ({ emitir: vi.fn(), autorizar: vi.fn(), acesso: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("node:fs", async importar => ({ ...await importar<typeof import("node:fs")>(), existsSync: () => false }));
vi.mock("@/lib/db", () => ({ get prisma() { return db; } }));
vi.mock("@/lib/servicos/boletos-sicoob", () => ({ emitirBoletoSicoob: simulacao.emitir }));
vi.mock("@/lib/acesso/servidor", () => ({ exigirPermissaoAcesso: simulacao.acesso }));
vi.mock("@/lib/autorizacao", () => ({ exigirPermissaoFinanceira: simulacao.autorizar }));
vi.mock("@/lib/integracoes/sicoob", () => ({ obterEstadoConfiguracaoSicoob: () => api }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(new URL(url, "http://local").search); } }));

const pasta = mkdtempSync(join(tmpdir(), "fila-sicoob-"));
const db = new PrismaClient({ datasources: { db: { url: "file:" + join(pasta, "teste.db").replaceAll("\\", "/") } } });
const api = { configurado: true, ambiente: "producao" };
const mes = "2099-05";
const vencimento = mes + "-12";
const id = "aa22b111-35d6-40cd-aa09-eabb6746a313";
const consultar = () => filaBoletosAluguel(db, mes, api);
const confirmar = () => {
  const f = new FormData();
  f.set("confirmar", "sim");
  return f;
};

beforeAll(async () => {
  await criarSchemaSinteticoDespesas(db);
  await db.contaBancaria.create({ data: { id: "emissora", codigoBanco: "756", nomeBanco: "Teste", apelido: "Teste",
    agencia: "0001", numero: "01", integracaoHabilitada: true, boletosHabilitados: true, ambiente: "PRODUCAO",
    numeroCliente: "1", numeroContaCorrenteApi: "2", codigoModalidade: 1, codigoEspecieDocumento: "DM" } });
  await db.empreendimento.create({ data: { id: "a", nome: "Exemplo" } });
  await db.unidade.create({ data: { id: "u", identificacao: "Sala 1", empreendimentoId: "a" } });
  await db.locatario.create({ data: { id: "l", nome: "Cliente", nomeNorm: "CLIENTE", cpfCnpj: "52998224725",
    cidade: "Goiânia", uf: "GO", cep: "74000000", endereco: "Rua A", numeroEndereco: "1", bairro: "Centro" } });
  await db.contrato.create({ data: { id: "c", unidadeId: "u", locatarioId: "l" } });
  const titulo = { contratoId: "c", empreendimentoId: "a", criadoManualBrisa: true, mesLancamento: mes, competencia: mes,
    vencimentoManual: vencimento, valor: 10000, iptu: 1000, cond: 2000, aluguelFiscal: true };
  await db.recebimento.createMany({ data: [
    { ...titulo, id },
    { ...titulo, valor: 20000, aluguelFiscal: false },
    { ...titulo, valor: 30000, criadoManualBrisa: false },
    { ...titulo, valor: 40000, recebido: 5000 },
    { ...titulo, valor: 50000, id: "com-boleto" },
    { ...titulo, valor: 60000, id: "excluido" },
  ] });
  await db.recursoGovernado.create({ data: { tipo: "TITULO", origemId: "BRISA:RECEBER:excluido",
    status: "EXCLUIDO", autorId: "adm", motivo: "teste" } });
  await db.boleto.create({ data: { id: "bol", recebimentoId: "com-boleto", contaBancariaId: "emissora", chaveIdempotencia: "bol",
    seuNumero: "1", numeroClienteBanco: 1, numeroContaBanco: 2, codigoModalidadeBanco: 1, especieDocumentoBanco: "DM",
    pagadorNome: "Cliente", pagadorCpfCnpj: "52998224725", dataVencimento: vencimento, valor: 53000,
    ambienteBanco: "PRODUCAO", status: "RESULTADO_DESCONHECIDO" } });
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SICOOB_BOLETOS_ALUGUEL", "1");
  simulacao.autorizar.mockResolvedValue({ sub: "operador" });
  simulacao.emitir.mockResolvedValue({ boleto: { id: "simulado" }, reutilizado: false });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$disconnect();
  for (const ext of ["", "-journal", "-wal", "-shm"]) rmSync(join(pasta, "teste.db" + ext), { force: true });
  rmdirSync(pasta);
});

describe("primeira emissão Sicoob para aluguel criado no Brisa", () => {
  it("só oferece aluguéis marcados, em aberto e sem boleto anterior", async () => {
    const fila = await consultar();
    expect(fila.itens).toEqual([expect.objectContaining({ id, total: 13000, vencimento, bloqueio: null })]);
    expect(JSON.stringify(fila)).not.toContain("52998224725");
    expect((await filaBoletosAluguel(db, mes, { ...api, ambiente: "sandbox" })).itens).toEqual([]);
    expect(simulacao.emitir).not.toHaveBeenCalled();
  });

  it("exige perfil, permissão, implantação ativa, confirmação e a mesma versão exibida", async () => {
    const item = { ...(await consultar()).itens[0], mes };
    simulacao.autorizar.mockRejectedValueOnce(new Error("sem acesso"));
    await expect(emitirBoleto(item, confirmar())).rejects.toThrow("sem acesso");
    expect(simulacao.acesso).toHaveBeenCalledWith("boletos.emitir", { global: true });
    expect(simulacao.autorizar).toHaveBeenCalledWith("EMITIR_BOLETOS");
    await expect(emitirBoleto(item, new FormData())).rejects.toThrow("erro=");
    await expect(emitirBoleto({ ...item, versao: "antiga" }, confirmar())).rejects.toThrow("erro=");
    vi.stubEnv("SICOOB_BOLETOS_ALUGUEL", "0");
    expect((await consultar()).itens).toEqual([]);
    await expect(emitirBoleto(item, confirmar())).rejects.toThrow("erro=");
    expect(simulacao.emitir).not.toHaveBeenCalled();
  });

  it("reconsulta a fila e passa ao serviço apenas os valores da base e da sessão", async () => {
    const item = { ...(await consultar()).itens[0], mes };
    const form = confirmar();
    form.set("dataVencimento", "2099-12-31");
    form.set("contaBancariaId", "outra");
    await expect(emitirBoleto(item, form)).rejects.toThrow("ok=");
    expect(simulacao.emitir).toHaveBeenCalledExactlyOnceWith({ recebimentoId: id, contaBancariaId: "emissora",
      dataVencimento: vencimento, usuarioId: "operador" });
    expect(await db.lancamentoCaixa.count()).toBe(0);
    expect(await db.pagamentoRecebimento.count()).toBe(0);
  });

  it("recusa quando a captura trouxe outra cobrança igual após a abertura da tela, inclusive se excluída localmente", async () => {
    const item = { ...(await consultar()).itens[0], mes };
    await db.tituloFinanceiroLegado.create({ data: { id: "outro", legadoId: "1", ultimoItemId: "t", snapshot: "{}", snapshotHash: "t",
      capturadoEm: new Date(), natureza: "RECEBER", escopo: "TITULO_RECEBER", competencia: mes, vencimento, valorDevido: 13000,
      valorPago: 0, valorAberto: 13000, situacaoNormalizada: "PENDENTE" } });
    await db.recursoGovernado.create({ data: { tipo: "TITULO", origemId: "WIDESYS:RECEBER:outro",
      status: "EXCLUIDO", autorId: "adm", motivo: "teste" } });
    expect((await consultar()).itens[0].bloqueio).toContain("Widesys");
    await expect(emitirBoleto(item, confirmar())).rejects.toThrow("erro=");
    expect(simulacao.emitir).not.toHaveBeenCalled();
  });
});
