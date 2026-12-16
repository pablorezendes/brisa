import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { PrismaClient, type Prisma } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "./testes-banco";
import { obterEditorDespesa, salvarDespesa } from "./servico";
import { LIMITE_ANEXO_DESPESA, lerAnexoDespesa, listarAnexosDespesa, salvarAnexoDespesa, validarArquivoDespesa } from "./anexos";

vi.mock("server-only", () => ({}));
let diretorio: string, contador = 0, db: PrismaClient;
const criarBanco = (arquivo: string) => new PrismaClient({ datasourceUrl: `file:${arquivo.replaceAll("\\", "/")}` });
const pdf = (sufixo = "fixture") => ({ nome: "nota.pdf", mimeType: "application/pdf", conteudo: new Uint8Array(Buffer.from(`%PDF-1.7\n${sufixo}\n%%EOF`)) });

beforeAll(async () => {
  diretorio = mkdtempSync(join(tmpdir(), "brisa-despesas-anexos-"));
  const modelo = criarBanco(join(diretorio, "modelo.db"));
  await criarSchemaSinteticoDespesas(modelo);
  await modelo.$disconnect();
}, 30000);
beforeEach(async () => {
  const arquivo = join(diretorio, `teste-${++contador}.db`);
  copyFileSync(join(diretorio, "modelo.db"), arquivo); db = criarBanco(arquivo);
  await db.usuario.createMany({ data: [
    { id: "admin", nome: "Administrador sintético", usuario: "admin", perfil: "ADMINISTRADOR", acessoGlobal: true },
    { id: "financeiro", nome: "Financeiro sintético", usuario: "fin", perfil: "FINANCEIRO", acessoGlobal: true, permissoesExtras: '["despesas.editar"]' },
    { id: "leitor", nome: "Financeiro leitor", usuario: "leitor", perfil: "FINANCEIRO", acessoGlobal: true },
    { id: "restrito", nome: "Financeiro restrito", usuario: "restrito", perfil: "FINANCEIRO", acessoGlobal: false, permissoesExtras: '["despesas.editar"]' },
    { id: "socio", nome: "Sócio sintético", usuario: "socio", perfil: "SOCIO", acessoGlobal: true, permissoesExtras: '["despesas.ver","despesas.editar"]' },
  ].map(u => ({ ...u, senhaHash: "nao-autenticavel" })) });
  await db.empreendimento.create({ data: { id: "e1", nome: "Prédio sintético" } });
  await db.tituloFinanceiroLegado.create({ data: { id: "legado", origem: "WIDESYS", escopo: "TITULO_PAGAR", legadoId: "legado", ultimoItemId: "item-legado", natureza: "PAGAR", competencia: "2026-10", situacaoNormalizada: "PENDENTE", statusImportacao: "STAGING", valorDevido: 256000, valorAberto: 256000, valorPago: 0, snapshot: "{}", snapshotHash: "captura-1", capturadoEm: new Date("2026-10-23T12:00:00Z") } });
  await db.despesaDocumento.create({ data: { id: "nota", origemChave: "WIDESYS:PAGAR:legado", origemHash: "captura-1", fornecedorNome: "Fornecedor sintético", numero: "NF-42-TESTE", emissao: "2026-10-07", competencia: "2026-10", total: 256000, criadoPorId: "admin", atualizadoPorId: "admin",
    rateios: { create: [{ ordem: 0, empreendimentoId: "e1", descricao: "Manutenção elétrica", valor: 256000 }] },
  } });
});
afterEach(async () => { vi.restoreAllMocks(); await db.$disconnect(); });
afterAll(() => {
  const alvo = resolve(diretorio);
  if (!alvo.toLowerCase().startsWith(`${resolve(tmpdir())}${sep}`.toLowerCase()) || !basename(alvo).startsWith("brisa-despesas-anexos-")) throw new Error("Diretório fora do escopo temporário.");
  rmSync(alvo, { recursive: true, force: true });
});

describe("arquivos privados de despesas", () => {
  it.each([
    ["application/pdf", Buffer.from(pdf().conteudo), "nota.pdf"],
    ["image/png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"), "nota.png"],
    ["image/jpeg", Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex"), "nota.jpg"],
  ] as const)("valida assinatura, terminação, extensão e MIME %s", (mimeType, bytes, nomeOriginal) => {
    expect(validarArquivoDespesa("nota.bin", mimeType, bytes)).toMatchObject({ mimeType, nomeOriginal, tamanho: bytes.byteLength });
    expect(() => validarArquivoDespesa(nomeOriginal, mimeType, bytes.subarray(0, -1))).toThrow("Formato inválido");
  });

  it("rejeita conteúdo disfarçado, MIME divergente, vazio e tamanho maior que 5 MB", () => {
    expect(() => validarArquivoDespesa("nota.pdf", "application/pdf", Buffer.from("<html>arquivo indevido</html>"))).toThrow("Formato inválido");
    expect(() => validarArquivoDespesa("nota.png", "image/png", pdf().conteudo)).toThrow("Formato inválido");
    expect(() => validarArquivoDespesa("nota.pdf", "application/pdf", new Uint8Array())).toThrow("5 MB");
    expect(() => validarArquivoDespesa("nota.pdf", "application/pdf", new Uint8Array(LIMITE_ANEXO_DESPESA + 1))).toThrow("5 MB");
    const limite = new Uint8Array(LIMITE_ANEXO_DESPESA); limite.set(Buffer.from("%PDF-1.7\n")); limite.set(Buffer.from("\n%%EOF"), limite.length - 6);
    expect(validarArquivoDespesa("nota.pdf", "application/pdf", limite).tamanho).toBe(LIMITE_ANEXO_DESPESA);
  });

  it("remove caminhos e caracteres de controle do nome", () => {
    expect(validarArquivoDespesa("C:\\privado\\subpasta\\no\u0000ta\r\n.pdf", "application/pdf", pdf().conteudo).nomeOriginal).toBe("nota.pdf");
    expect(validarArquivoDespesa("no\u202Eta.exe", "application/pdf", pdf().conteudo).nomeOriginal).toBe("nota.pdf");
    expect(validarArquivoDespesa("n".repeat(200) + ".bin", "application/pdf", pdf().conteudo).nomeOriginal).toBe("n".repeat(156) + ".pdf");
    expect(() => validarArquivoDespesa("\r\n", "application/pdf", pdf().conteudo)).toThrow("nome");
  });

  it.each([
    { tamanho: 1 }, { hash: "inconsistente" }, { mimeType: "text/html" }, { conteudo: Buffer.from(pdf("alterou").conteudo) },
  ])("bloqueia download de anexo com integridade inválida (%#)", async data => {
    const salvo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.despesaAnexo.update({ where: { id: salvo.id }, data });
    await expect(lerAnexoDespesa(db, salvo.id, "admin")).rejects.toThrow("Anexo indisponível");
  });

  it("mantém anexo anterior e corrige a extensão do download sem alterar o banco", async () => {
    const salvo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.despesaAnexo.update({ where: { id: salvo.id }, data: { nomeOriginal: "no\u202eta.bin" } });
    const lido = await lerAnexoDespesa(db, salvo.id, "admin");
    expect(lido.nomeOriginal).toBe("nota.pdf");
    expect(lido).not.toHaveProperty("hash");
    expect((await db.despesaAnexo.findUniqueOrThrow({ where: { id: salvo.id } })).nomeOriginal).toBe("no\u202eta.bin");
  });

  it("salva bytes no banco privado, lista somente metadados e deduplica conteúdo renomeado", async () => {
    const salvo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    const repetido = await salvarAnexoDespesa(db, "nota", "admin", { ...pdf(), nome: "outra-copia.pdf" });
    expect(repetido).toEqual(salvo);
    expect(await db.despesaAnexo.count()).toBe(1);
    const lista = await listarAnexosDespesa(db, "nota", "financeiro");
    expect(lista).toEqual([salvo]);
    expect(Object.keys(lista[0]).sort()).toEqual(["id", "mimeType", "nomeOriginal", "tamanho"]);
    const lido = await lerAnexoDespesa(db, salvo.id, "leitor");
    expect(Buffer.from(lido.conteudo)).toEqual(Buffer.from(pdf().conteudo));
  });

  it("limita 10 anexos, mas repetir um dos dez continua idempotente", async () => {
    // Prepara nove registros em uma operação; testa a fronteira real no décimo
    // upload sem repetir dez transações de setup em disco no Windows.
    await db.despesaAnexo.createMany({ data: Array.from({ length: 9 }, (_, i) => {
      const arquivo = pdf(`fixture-${i}`);
      return { ...validarArquivoDespesa(arquivo.nome, arquivo.mimeType, arquivo.conteudo), despesaId: "nota", criadoPorId: "admin", conteudo: Buffer.from(arquivo.conteudo) };
    }) });
    await salvarAnexoDespesa(db, "nota", "admin", pdf("fixture-9"));
    await expect(salvarAnexoDespesa(db, "nota", "admin", pdf("fixture-11"))).rejects.toThrow("10 anexos");
    await expect(salvarAnexoDespesa(db, "nota", "admin", pdf("fixture-0"))).resolves.toMatchObject({ nomeOriginal: "nota.pdf" });
    expect(await db.despesaAnexo.count()).toBe(10);
  });

  it.each(["restrito", "socio"])("perfil %s não acessa documento completo nem com ID conhecido", async usuarioId => {
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await expect(listarAnexosDespesa(db, "nota", usuarioId)).rejects.toThrow("permissão");
    await expect(lerAnexoDespesa(db, anexo.id, usuarioId)).rejects.toThrow("permissão");
    await expect(salvarAnexoDespesa(db, "nota", usuarioId, pdf("novo"))).rejects.toThrow("permissão");
    expect(await db.despesaAnexo.count()).toBe(1);
  });

  it("falta de permissão de edição e bloqueio explícito impedem upload", async () => {
    await expect(salvarAnexoDespesa(db, "nota", "leitor", pdf())).rejects.toThrow("permissão");
    await db.regraAcesso.create({ data: { usuarioId: "financeiro", tipo: "EMPREENDIMENTO", recursoId: "e1", efeito: "BLOQUEAR" } });
    await expect(salvarAnexoDespesa(db, "nota", "financeiro", pdf())).rejects.toThrow("permissão");
    expect(await db.despesaAnexo.count()).toBe(0);
  });

  it("revalida usuário no banco na leitura e dentro da transação de gravação", async () => {
    const anexo = await salvarAnexoDespesa(db, "nota", "financeiro", pdf());
    await db.usuario.update({ where: { id: "financeiro" }, data: { ativo: false } });
    await expect(lerAnexoDespesa(db, anexo.id, "financeiro")).rejects.toThrow("permissão");
    await db.usuario.update({ where: { id: "financeiro" }, data: { ativo: true } });
    const transacao = db.$transaction.bind(db);
    vi.spyOn(db, "$transaction").mockImplementation((async (executar: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      await db.usuario.update({ where: { id: "financeiro" }, data: { permissoesNegadas: '["despesas.editar"]' } });
      return transacao(executar);
    }) as typeof db.$transaction);
    await expect(salvarAnexoDespesa(db, "nota", "financeiro", pdf("após-revogação"))).rejects.toThrow("permissão");
    expect(await db.despesaAnexo.count()).toBe(1);
  });

  it("nota excluída nega todos os anexos", async () => {
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.recursoGovernado.create({ data: { tipo: "TITULO", origemId: "WIDESYS:PAGAR:legado", status: "EXCLUIDO", motivo: "Exclusão sintética", autorId: "admin" } });
    await expect(listarAnexosDespesa(db, "nota", "admin")).rejects.toThrow("lixeira");
    await expect(lerAnexoDespesa(db, anexo.id, "admin")).rejects.toThrow("lixeira");
    await expect(salvarAnexoDespesa(db, "nota", "admin", pdf("novo"))).rejects.toThrow("lixeira");
    expect(await db.despesaAnexo.count()).toBe(1);
  });

  it.each([null, "WIDESYS:PAGAR:ausente"])("anexo de despesa sem título Widesys ativo (%s) fica indisponível inclusive pelo ID", async origemChave => {
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.despesaDocumento.update({ where: { id: "nota" }, data: { origemChave } });
    await expect(listarAnexosDespesa(db, "nota", "admin")).rejects.toThrow("Despesa não encontrada");
    await expect(lerAnexoDespesa(db, anexo.id, "admin")).rejects.toThrow("Despesa não encontrada");
    await expect(salvarAnexoDespesa(db, "nota", "admin", pdf("novo"))).rejects.toThrow("Despesa não encontrada");
    expect(await db.despesaAnexo.count()).toBe(1);
  });

  it("documento com comissão não expõe anexo integral ao financeiro", async () => {
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.despesaRateio.updateMany({ where: { despesaId: "nota" }, data: { categoria: "Comissão" } });
    await expect(listarAnexosDespesa(db, "nota", "financeiro")).rejects.toThrow("restrit");
    await expect(lerAnexoDespesa(db, anexo.id, "financeiro")).rejects.toThrow("restrit");
    await expect(salvarAnexoDespesa(db, "nota", "financeiro", pdf("novo"))).rejects.toThrow("restrit");
    await expect(lerAnexoDespesa(db, anexo.id, "admin")).resolves.toMatchObject({ id: anexo.id });
  });

  it.each([
    { descricao: "Comissão" }, { pagamentoObservacao: "Corretagem" }, { categoriaCodigo: "ADMINISTRACAO_COMISSAO" },
  ])("protege os anexos quando o conteúdo ou a categoria passa a ser restrito (%#)", async data => {
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.despesaDocumento.update({ where: { id: "nota" }, data });
    await expect(lerAnexoDespesa(db, anexo.id, "financeiro")).rejects.toThrow("restrit");
    await expect(listarAnexosDespesa(db, "nota", "financeiro")).rejects.toThrow("restrit");
    await expect(obterEditorDespesa(db, { id: "nota" }, { id: "financeiro" })).rejects.toThrow("restrit");
    await expect(lerAnexoDespesa(db, anexo.id, "admin")).resolves.toMatchObject({ id: anexo.id });
  });

  it("nomes restritos também são protegidos no editor e no acesso direto", async () => {
    const aberto = await obterEditorDespesa(db, { id: "nota" }, { id: "financeiro" });
    const arquivo = { ...pdf(), nome: "Comissão.pdf" };
    await expect(salvarAnexoDespesa(db, "nota", "financeiro", arquivo)).rejects.toThrow("restrit");
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", arquivo);
    await expect(lerAnexoDespesa(db, anexo.id, "financeiro")).rejects.toThrow("restrit");
    await expect(listarAnexosDespesa(db, "nota", "financeiro")).rejects.toThrow("restrit");
    await expect(obterEditorDespesa(db, { id: "nota" }, { id: "financeiro" })).rejects.toThrow("restrit");
    await expect(obterEditorDespesa(db, { id: "nota" }, { id: "admin" })).resolves.toMatchObject({ sigilo: { restrita: true } });
    await expect(salvarDespesa(db, { ...aberto.documento, requestId: "teste-anexo-restrito", pagamento: { modo: "MANTER" } }, { id: "financeiro" }))
      .rejects.toMatchObject({ codigo: "COMISSAO_RESTRITA" });
    expect(await db.despesaEvento.count()).toBe(0);
  });

  it("impede que observação restrita seja lançada por pessoa sem acesso antes de gravar pagamento", async () => {
    await db.usuario.update({ where: { id: "financeiro" }, data: { permissoesExtras: '["despesas.editar","caixa.editar"]' } });
    await expect(salvarDespesa(db, {
      requestId: "teste-observacao-restrita", fornecedorNome: "Fornecedor sintético", numero: "42",
      emissao: "2026-10-07", competencia: "2026-10", total: 100, statusRateio: "CONFERIDO",
      rateios: [{ empreendimentoId: "e1", descricao: "Manutenção", valor: 100 }],
      pagamento: { modo: "REGISTRAR", data: "2026-10-08", centroCusto: "BRISA", via: "PIX", categoria: "Manutenção", observacao: "Comissão" },
    }, { id: "financeiro" })).rejects.toMatchObject({ codigo: "COMISSAO_RESTRITA" });
    expect(await db.lancamentoCaixa.count()).toBe(0);
  });

  it("não revela anexos de um título com pagamento local restrito pelo ID", async () => {
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.lancamentoCaixa.create({ data: { id: "saida", tipo: "SAIDA", valor: 256000, mesReferencia: "2026-10", centroCusto: "BRISA", criadoManualBrisa: true } });
    await db.recebimentoWidesysLocal.create({ data: {
      id: "baixa", tituloId: "legado", lancamentoCaixaId: "saida", valor: 256000, dataPagamento: "2026-10-08", via: "PIX",
      usuarioId: "admin", restrito: true, valorPagoOrigemNaBaixa: 0, valorAbertoOrigemNaBaixa: 256000, valorDevidoOrigemNaBaixa: 256000,
    } });
    await expect(lerAnexoDespesa(db, anexo.id, "financeiro")).rejects.toThrow("restrit");
    await expect(lerAnexoDespesa(db, anexo.id, "admin")).resolves.toMatchObject({ id: anexo.id });
  });

  it("sigilo comprovado por vínculo antigo continua valendo no acesso direto", async () => {
    const anexo = await salvarAnexoDespesa(db, "nota", "admin", pdf());
    await db.despesaDocumento.create({ data: { id: "historica", fornecedorNome: "Fornecedor sintético", numero: "", emissao: "", competencia: "2026-10", total: 256000, criadoPorId: "admin", atualizadoPorId: "admin", restrita: true } });
    await db.unificacaoRegistro.create({ data: { chave: "WIDESYS:PAGAR:legado", dominio: "PAGAR", origem: "WIDESYS", origemId: "legado", hashFonte: "antiga", status: "VINCULADO", destinoChave: "BRISA:PAGAR:historica" } });
    await expect(lerAnexoDespesa(db, anexo.id, "financeiro")).rejects.toThrow("restrit");
    await expect(lerAnexoDespesa(db, anexo.id, "admin")).resolves.toMatchObject({ id: anexo.id });
  });
});
