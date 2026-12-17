import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { montarPolitica } from "../acesso/politica";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { movimentosParaConciliar, type MovimentoOfx } from "./movimentos";
import { contaConciliada, consultarOfx, decidirOfx, importarOfx, podeConciliarOfx, relatarOfx } from "./servico";

vi.mock("server-only", () => ({}));
vi.mock("./movimentos", async original => ({
  ...await original<typeof import("./movimentos")>(),
  movimentosParaConciliar: vi.fn(),
}));

const politica = (perfil: string, negadas: string[] = [], global = true) => montarPolitica({
  id: "teste-" + perfil, ativo: true, perfil, acessoGlobal: global, regrasAcesso: [],
  permissoesExtras: '["pagamentos.conciliar","cadastros.sensiveis","caixa.ver","contas.ver"]',
  permissoesNegadas: JSON.stringify(negadas),
});
const admin = politica("ADMINISTRADOR");
const financeiro = politica("FINANCEIRO");
const movimento: MovimentoOfx = {
  chave: "BRISA:MOVIMENTO:local", data: "2026-12-17", valor: -12345, descricao: "Manutenção", contaId: "a",
};
const transacao = (id: string, valor = "-123.45", data = "20261217") =>
  `<STMTTRN><TRNTYPE>${valor.startsWith("-") ? "DEBIT" : "CREDIT"}<DTPOSTED>${data}` +
  `<TRNAMT>${valor}<FITID>${id}<MEMO>Texto bancario reservado</STMTTRN>`;
const ofx = (linhas: string, numero = "0011800", agencia = "03299") => Buffer.from(
  "<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL<BANKACCTFROM><BANKID>0756" +
  (agencia ? "<BRANCHID>" + agencia : "") + `<ACCTID>${numero}</BANKACCTFROM>` +
  `<BANKTRANLIST>${linhas}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
);
type Linha = Awaited<ReturnType<typeof consultarOfx>>["linhas"][number];
const vincular = (extratoId: string, l: Linha) => ({
  extratoId, linhaId: l.id, versao: l.versao, acao: "CONCILIAR" as const,
  assinatura: l.opcoes[0].assinatura, confirmarConta: false,
});
const cliente = (arquivo: string) => new PrismaClient({ datasourceUrl: "file:" + arquivo.replaceAll("\\", "/") });
let diretorio: string, db: PrismaClient, contador = 0;
const banco = { codigoBanco: "756", nomeBanco: "Sicoob", agencia: "3299", apelido: "Teste" };

beforeAll(async () => {
  diretorio = mkdtempSync(join(tmpdir(), "brisa-ofx-"));
  const modelo = cliente(join(diretorio, "modelo.db"));
  try {
    await criarSchemaSinteticoDespesas(modelo);
    await modelo.contaBancaria.createMany({ data: [
      { ...banco, id: "a", numero: "1180-0" }, { ...banco, id: "b", numero: "11801" },
    ] });
    await modelo.lancamentoCaixa.create({ data: { id: "local", criadoManualBrisa: true, centroCusto: "GERAL",
      tipo: "SAIDA", mesReferencia: "2026-12", data: movimento.data, valor: 12345, descricao: movimento.descricao } });
  } finally {
    await modelo.$disconnect();
  }
}, 30000);

beforeEach(() => {
  const arquivo = join(diretorio, `teste-${++contador}.db`);
  copyFileSync(join(diretorio, "modelo.db"), arquivo);
  db = cliente(arquivo);
  vi.mocked(movimentosParaConciliar).mockResolvedValue([movimento]);
});
afterEach(async () => { await db.$disconnect(); });
afterAll(() => {
  if (dirname(resolve(diretorio)) !== resolve(tmpdir()) || !basename(diretorio).startsWith("brisa-ofx-")) {
    throw new Error("Diretório de teste inválido.");
  }
  rmSync(diretorio, { recursive: true, force: true });
});

describe("importação e conciliação OFX em SQLite", () => {
  it("reúsa lotes reordenados e linhas de períodos sobrepostos, separando FITIDs e contas distintos", async () => {
    const a = transacao("01"), b = transacao("02"), c = transacao("03", "42.61", "20261218");
    const primeiro = await importarOfx(db, admin, "a", ofx(a + b));
    expect(primeiro).toMatchObject({ novas: 2, existentes: 0, repetido: false });
    expect(await importarOfx(db, admin, "a", ofx(b + a + b, "1180-0")))
      .toEqual({ id: primeiro.id, novas: 0, existentes: 2, repetido: true });
    const outro = await importarOfx(db, admin, "a", ofx(b + c));
    expect(outro).toMatchObject({ novas: 1, existentes: 1 });
    const consulta = await consultarOfx(db, admin, outro.id);
    expect(consulta.linhas.map(l => l.valor)).toEqual([4261, -12345]);
    expect(consulta.extrato).toMatchObject({ de: "2026-12-17", ate: "2026-12-18" });
    expect(await importarOfx(db, admin, "b", ofx(a, "11801"))).toMatchObject({ novas: 1 });
    expect(await db.ofxExtrato.count()).toBe(3);
    expect(await db.ofxLinha.count()).toBe(4);
    expect(await db.ofxItem.count()).toBe(5);
    const relatorio = await relatarOfx(db,admin,"2026-12-17","2026-12-18");
    expect(relatorio).toHaveLength(4);
    expect(relatorio.reduce((s,l)=>s+l.valor,0)).toBe(4261-3*12345);
    const limitado = await relatarOfx(db,financeiro,"2026-12-17","2026-12-17");
    expect(limitado).toHaveLength(2);
    expect(JSON.stringify(limitado)).not.toContain("Texto bancario reservado");
    await expect(relatarOfx(db,politica("FINANCEIRO",["caixa.ver"]),"2026-12-17","2026-12-18")).rejects.toThrow("autorização");
    expect(await db.ofxEvento.count()).toBe(0);
  });

  it("cancela o lote inteiro se o banco reutilizar o FITID com outro valor", async () => {
    await importarOfx(db, admin, "a", ofx(transacao("02")));
    await expect(importarOfx(db, admin, "a", ofx(transacao("01") + transacao("02", "90.00"))))
      .rejects.toThrow("mesmo identificador");
    expect(await db.ofxExtrato.count()).toBe(1);
    expect(await db.ofxLinha.findMany({ select: { valor: true } })).toEqual([{ valor: -12345 }]);
  });

  it("impede importar na conta errada, ambígua ou inativa", async () => {
    const linha = transacao("01");
    await expect(importarOfx(db, admin, "b", ofx(linha))).rejects.toThrow("conta");
    await expect(importarOfx(db, admin, "a", ofx(linha, "11800", "7777"))).rejects.toThrow("conta");
    await db.contaBancaria.create({ data: { ...banco, agencia: "1111", numero: "11800" } });
    await expect(importarOfx(db, admin, "a", ofx(linha, "11800", ""))).rejects.toThrow("conta");
    await db.contaBancaria.update({ where: { id: "a" }, data: { ativa: false } });
    await expect(importarOfx(db, admin, "a", ofx(linha))).rejects.toThrow("conta");
    expect(await db.ofxExtrato.count()).toBe(0);
  });

  it("mantém o vínculo entre extratos, impede dupla conciliação e permite desfazer com auditoria sem tocar no caixa", async () => {
    const antes = await db.lancamentoCaixa.findMany();
    const { id } = await importarOfx(db, admin, "a", ofx(transacao("01") + transacao("02")));
    const { linhas } = await consultarOfx(db, admin, id);
    expect(linhas.map(l => l.estado)).toEqual(["escolher", "escolher"]);
    const primeira = vincular(id, linhas[0]);
    const segunda = vincular(id, linhas[1]);
    await decidirOfx(db, admin, primeira);
    await expect(decidirOfx(db, admin, segunda)).rejects.toThrow("mudou");
    await expect(decidirOfx(db, admin, { ...primeira, acao: "DESFAZER" })).rejects.toThrow("mudou");
    const sobreposto = await importarOfx(db, admin, "a", ofx(transacao("02") + transacao("01") + transacao("03")));
    const atualizado = await consultarOfx(db, admin, sobreposto.id);
    const ligada = atualizado.linhas.find(l => l.id === primeira.linhaId)!;
    expect(ligada).toMatchObject({ estado: "conciliado", versao: 1 });
    expect(atualizado.linhas.filter(l => l.estado === "semPar")).toHaveLength(2);
    const unicas = await relatarOfx(db,admin,"2026-12-01","2026-12-31");
    expect(unicas.filter(l=>l.estado==="conciliado")).toHaveLength(1);
    expect(unicas.filter(l=>l.estado==="semPar")).toHaveLength(2);
    expect(atualizado.semVinculo).toHaveLength(0);
    await decidirOfx(db, admin, { ...primeira, extratoId: sobreposto.id, acao: "DESFAZER", versao: ligada.versao });
    expect((await consultarOfx(db, admin, id)).semVinculo).toEqual([movimento]);
    expect(await db.ofxEvento.findMany({ select: { acao: true, usuarioId: true, movimentoChave: true }, orderBy: { acao: "asc" } }))
      .toEqual(["CONCILIAR", "DESFAZER"].map(acao => ({ acao, usuarioId: admin.usuarioId, movimentoChave: movimento.chave })));
    expect(await db.lancamentoCaixa.findMany()).toEqual(antes);
    expect(await db.pagamentoRecebimento.count()).toBe(0);
  });

  it("revalida assinatura e dados do movimento, sinalizando alteração posterior", async () => {
    const { id } = await importarOfx(db, admin, "a", ofx(transacao("01")));
    const op = vincular(id, (await consultarOfx(db, admin, id)).linhas[0]);
    await expect(decidirOfx(db, admin, { ...op, assinatura: "invalida" })).rejects.toThrow("mudou");
    vi.mocked(movimentosParaConciliar).mockResolvedValueOnce([{ ...movimento, descricao: "Alterado" }]);
    await expect(decidirOfx(db, admin, op)).rejects.toThrow("mudou");
    expect(await db.ofxEvento.count()).toBe(0);
    await decidirOfx(db, admin, op);
    vi.mocked(movimentosParaConciliar).mockResolvedValue([{ ...movimento, valor: -1 }]);
    expect((await consultarOfx(db, admin, id)).linhas[0].estado).toBe("revisar");
    expect((await consultarOfx(db, financeiro, id)).linhas).toHaveLength(0);
  });

  it("exclui outro sinal, conta incompatível e datas distantes, exigindo confirmação para movimento avulso", async () => {
    const { id } = await importarOfx(db, admin, "a", ofx(transacao("01")));
    vi.mocked(movimentosParaConciliar).mockResolvedValue([
      { ...movimento, chave: "credito", valor: 12345 }, { ...movimento, chave: "outra", contaId: "b" },
      { ...movimento, chave: "antiga", data: "2026-12-09" }, { ...movimento, chave: "incompativel", contaIncompativel: true },
      { ...movimento, contaId: null },
    ]);
    const [linha] = (await consultarOfx(db, admin, id)).linhas;
    expect(linha.opcoes.map(o => o.chave)).toEqual([movimento.chave]);
    const op = vincular(id, linha);
    await expect(decidirOfx(db, admin, op)).rejects.toThrow("Confirme");
    await expect(decidirOfx(db, financeiro, { ...op, confirmarConta: true })).rejects.toThrow("mudou");
    await decidirOfx(db, admin, { ...op, confirmarConta: true });
    expect(await db.ofxEvento.count()).toBe(1);
    const vinculo = await db.ofxLinha.findFirstOrThrow({ include: {
      itens: { include: { extrato: { include: { conta: true } } } },
    } });
    const avulso = { ...movimento, contaId: null };
    expect(contaConciliada(avulso, vinculo)).toBe("a");
    expect(contaConciliada({ ...avulso, descricao: "Alterado" }, vinculo)).toBeNull();
    expect(contaConciliada(avulso, { ...vinculo, movimentoHash: null })).toBeNull();
    vinculo.itens[0].extrato.conta.numero = "99999";
    expect(contaConciliada(avulso, vinculo)).toBeNull();
  });

  it("no financeiro mostra só o movimento autorizado de mesma data, valor e conta, sem expor o histórico bancário", async () => {
    const { id } = await importarOfx(db, admin, "a", ofx(transacao("01") + transacao("02", "-123.45", "20261216")));
    const consulta = await consultarOfx(db, financeiro, id);
    expect(consulta.linhas).toHaveLength(1);
    expect(consulta.linhas[0]).toMatchObject({ data: movimento.data, estado: "sugestao" });
    expect(JSON.stringify(consulta)).not.toContain("Texto bancario reservado");
    await decidirOfx(db, financeiro, vincular(id, consulta.linhas[0]));
    expect((await consultarOfx(db, financeiro, id)).linhas[0].estado).toBe("conciliado");
    expect(await db.ofxEvento.findFirst()).toMatchObject({ usuarioId: financeiro.usuarioId });
  });

  it("rejeita perfil indevido, carteira parcial e permissão revogada antes de consultar ou alterar dados", async () => {
    const { id } = await importarOfx(db, admin, "a", ofx(transacao("01")));
    const op = vincular(id, (await consultarOfx(db, admin, id)).linhas[0]);
    for (const acesso of [politica("OPERADOR"), politica("FINANCEIRO", [], false),
      ...["pagamentos.conciliar", "caixa.ver", "contas.ver", "cadastros.sensiveis"].map(c => politica("FINANCEIRO", [c]))]) {
      expect(podeConciliarOfx(acesso)).toBe(false);
      await expect(importarOfx(db, acesso, "a", ofx(transacao("02")))).rejects.toThrow("autorização");
      await expect(consultarOfx(db, acesso, id)).rejects.toThrow("autorização");
      await expect(decidirOfx(db, acesso, op)).rejects.toThrow("autorização");
    }
    expect(await db.ofxLinha.count()).toBe(1);
    expect(await db.ofxEvento.count()).toBe(0);
  });
});
