import { PrismaClient, type ConviteAtualizacao } from "@prisma/client";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";
import { proprietarioManual } from "@/lib/fiscal/dados-aluguel";
import { ErroFiscal } from "@/lib/fiscal/dominio";
import { abrirConvite, decidir, ErroConvite, hash, indisponivel, linkAtivo, responder } from "./convites";

vi.mock("server-only", () => ({}));

const pasta = mkdtempSync(join(tmpdir(), "teste-convite-"));
const db = new PrismaClient({ datasources: { db: { url: "file:" + join(pasta, "isolado.db").replaceAll("\\", "/") } } });
const adm = "administrador";
const dados = {
  nome: "Pessoa de Exemplo", cpfCnpj: "529.982.247-25", email: "Novo@EXAMPLE.ORG",
  telefone: "(11) 99999-0000", cep: "01001-000", endereco: "Praça de Exemplo", numeroEndereco: "10",
  complementoEndereco: "Sala 3", bairro: "Centro", cidade: "São Paulo", uf: "sp",
  // Campos externos à resposta não podem mudar a identidade ou o IBGE calculado pelo servidor.
  municipio: "5208707", pessoaId: "outra", confirmar: true,
};
const dia = 86_400_000;
const abrir = (id: string, agora?: Date) => db.$transaction(tx => abrirConvite(tx, id, adm, agora));
const obter = (id: string) => db.conviteAtualizacao.findUniqueOrThrow({ where: { id } });
const decidirComoAdm = (c: ConviteAtualizacao, acao: string) =>
  db.$transaction(tx => decidir(tx, c.pessoaId, c.id, c.atualizadoEm.toISOString(), acao, adm));
const pessoa = (id: string) => db.pessoa.findUniqueOrThrow({ where: { id }, include: { emails: true, papeis: true } });

async function criarPessoa(id: string, origem = "BRISA", cpfCnpj: string | null = null) {
  const fonte = { origem, legadoId: "origem-" + id, snapshot: "{}", snapshotHash: "hash-" + id };
  const email = "original@example.org";
  await db.$transaction(tx => tx.pessoa.create({ data: {
    id, ...fonte, nome: "Pessoa Original", nomeNorm: "PESSOA ORIGINAL", cpfCnpj, cidade: "Goiânia", uf: "GO",
    papeis: { create: { ...fonte, papel: "PROPRIETARIO" } },
    emails: { create: { ...fonte, email, emailNorm: email, principal: true } },
  } }));
}

function token(c: ConviteAtualizacao, agora?: Date) {
  const url = new URL(linkAtivo(c, agora)!);
  expect(url.pathname).toBe("/atualizar-cadastro");
  expect(url.search).toBe("");
  const valor = url.hash.slice(1);
  expect(valor).toMatch(/^[\w-]{43}$/);
  expect(c.tokenHash).toBe(hash(valor));
  expect(JSON.stringify(c).includes(valor)).toBe(false);
  return valor;
}

async function enviar(pessoaId: string, resposta = dados) {
  const c = await abrir(pessoaId);
  expect(await responder(db, token(c), "enviar", resposta)).toEqual({ ok: true });
  return obter(c.id);
}

beforeAll(async () => {
  vi.stubEnv("AUTH_SECRET", "chave-fixture-descartavel-uso-somente-no-teste");
  vi.stubEnv("APP_PUBLIC_URL", "http://127.0.0.1:3000");
  await criarSchemaSinteticoDespesas(db);
  await db.$transaction(tx => tx.usuario.create({ data: { id: adm, nome: "Admin de teste", perfil: "ADMINISTRADOR",
    usuario: "administrador", senhaHash: "inutilizavel" } }));
});

beforeEach(async () => {
  await db.$transaction([
    db.cadastroFiscalCliente.deleteMany(), db.conviteAtualizacao.deleteMany(), db.recursoGovernado.deleteMany(),
    db.pessoaEmail.deleteMany(), db.pessoaPapel.deleteMany(), db.pessoa.deleteMany(),
    db.usuario.update({ where: { id: adm }, data: { ativo: true, perfil: "ADMINISTRADOR" } }),
  ]);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$disconnect();
  for (const ext of ["", "-journal", "-wal", "-shm"]) rmSync(join(pasta, "isolado.db" + ext), { force: true });
  rmdirSync(pasta);
});

describe("convite de atualização cadastral", () => {
  it("reutiliza o link enquanto aberto, valida no servidor e não revela dados na resposta pública", async () => {
    await criarPessoa("alvo");
    const c = await abrir("alvo");
    const chave = token(c);
    expect((await abrir("alvo")).id).toBe(c.id);
    expect(await db.conviteAtualizacao.count()).toBe(1);
    expect(await responder(db, chave, "verificar", null)).toEqual({ ok: true });
    expect(await responder(db, "invalido", "verificar", null)).toEqual(indisponivel);
    const invalida = await responder(db, chave, "enviar", {
      ...dados, confirmar: false, cpfCnpj: "123", email: "email-invalido", cep: "00000-000", cidade: "Goiânia", uf: "SP",
    });
    expect(invalida).toMatchObject({ ok: false, campos: { cpfCnpj: expect.any(String), email: expect.any(String),
      cep: expect.any(String), cidade: expect.any(String), confirmar: expect.any(String) } });
    expect(await obter(c.id)).toMatchObject({ estado: "ABERTO", dados: null });
    expect(await responder(db, chave, "enviar", dados)).toEqual({ ok: true });
    expect(await responder(db, chave, "verificar", null)).toEqual(indisponivel);
    expect(await responder(db, chave, "enviar", { ...dados, email: "outra@example.org" })).toEqual(indisponivel);
    const enviado = await obter(c.id);
    expect(linkAtivo(enviado)).toBeNull();
    const resposta = JSON.parse(enviado.dados!);
    expect(resposta).toMatchObject({ email: "novo@example.org", cpfCnpj: "52998224725", telefone: "5511999990000", municipio: "3550308" });
    expect(resposta).not.toHaveProperty("pessoaId");
    await expect(abrir("alvo")).rejects.toThrow(ErroConvite);
    expect(await db.cadastroFiscalCliente.count()).toBe(0);
  });

  it("expira em sete dias, encerra o convite antigo e permite revogar o novo sem aceitar o link depois", async () => {
    await criarPessoa("alvo");
    const inicio = new Date(Date.now() - 8 * dia);
    const c = await abrir("alvo", inicio);
    const expirado = token(c, inicio);
    expect(c.expiraEm.getTime()).toBe(inicio.getTime() + 7 * dia);
    expect(linkAtivo(c, c.expiraEm)).toBeNull();
    expect(await responder(db, expirado, "enviar", dados)).toEqual(indisponivel);
    const novo = await abrir("alvo");
    expect(novo.id).not.toBe(c.id);
    expect(await obter(c.id)).toMatchObject({ estado: "ENCERRADO", abertoPara: null });
    const revogado = token(novo);
    await expect(decidirComoAdm(novo, "aprovar")).rejects.toThrow(ErroConvite);
    expect(await decidirComoAdm(novo, "revogar")).toBe("REVOGADO");
    expect(await responder(db, revogado, "enviar", dados)).toEqual(indisponivel);
    expect(await obter(novo.id)).toMatchObject({ decididoPor: adm, abertoPara: null, dados: null });
    expect(await db.cadastroFiscalCliente.count()).toBe(0);
  });

  it("invalida o convite se a identidade do cliente mudar antes do envio ou da aprovação", async () => {
    await criarPessoa("alvo");
    const anterior = await abrir("alvo");
    const chave = token(anterior);
    await db.$transaction(tx => tx.pessoa.update({ where: { id: "alvo" }, data: { nome: "Cadastro atualizado" } }));
    expect(await responder(db, chave, "enviar", dados)).toEqual(indisponivel);
    const c = await enviar("alvo");
    expect(c.id).not.toBe(anterior.id);
    await db.$transaction(tx => tx.pessoa.update({ where: { id: "alvo" }, data: { nome: "Identidade diferente" } }));
    await expect(decidirComoAdm(c, "aprovar")).rejects.toThrow(/cadastro mudou/i);
    expect(await db.cadastroFiscalCliente.count()).toBe(0);
    expect(await decidirComoAdm(c, "recusar")).toBe("RECUSADO");
    expect(await obter(c.id)).toMatchObject({ abertoPara: null, dados: null });
  });

  it("recusa um link com emissor desautorizado ou pessoa excluída", async () => {
    await criarPessoa("alvo");
    const chave = token(await abrir("alvo"));
    await db.$transaction(tx => tx.usuario.update({ where: { id: adm }, data: { perfil: "CONSULTA" } }));
    expect(await responder(db, chave, "verificar", null)).toEqual(indisponivel);
    await db.$transaction([
      db.usuario.update({ where: { id: adm }, data: { perfil: "ADMINISTRADOR" } }),
      db.recursoGovernado.create({ data: { tipo: "PESSOA", origemId: "alvo", status: "EXCLUIDO", autorId: adm, motivo: "teste" } }),
    ]);
    expect(await responder(db, chave, "enviar", dados)).toEqual(indisponivel);
    await expect(abrir("alvo")).rejects.toThrow(ErroConvite);
  });

  it("renova um link cujo criador perdeu acesso sem reativá-lo depois", async () => {
    await criarPessoa("alvo");
    const inicial = await abrir("alvo");
    await db.$transaction([
      db.usuario.update({ where:{id:adm},data:{ativo:false} }),
      db.usuario.create({ data:{id:"segundo",usuario:"segundo",nome:"Outra pessoa",perfil:"ADMINISTRADOR",senhaHash:"inutilizavel"} }),
    ]);
    const novo = await db.$transaction(tx => abrirConvite(tx,"alvo","segundo"));
    expect(novo.id).not.toBe(inicial.id);
    expect(await responder(db,token(novo),"verificar",null)).toEqual({ok:true});
    await db.usuario.update({ where:{id:adm},data:{ativo:true} });
    expect(await responder(db,token(inicial),"verificar",null)).toEqual(indisponivel);
  });

  it("impede decisão sobre outro cliente ou versão antiga e não substitui o perfil após recusa", async () => {
    await criarPessoa("alvo");
    const c = await enviar("alvo");
    await expect(decidirComoAdm({ ...c, pessoaId: "outra" }, "aprovar")).rejects.toThrow(ErroConvite);
    await expect(decidirComoAdm({ ...c, atualizadoEm: new Date(0) }, "aprovar")).rejects.toThrow(ErroConvite);
    expect(await decidirComoAdm(c, "aprovar")).toBe("APROVADO");
    await expect(decidirComoAdm(c, "aprovar")).rejects.toThrow(ErroConvite);
    const alteracao = await enviar("alvo", { ...dados, email: "alterado@example.org" });
    expect(await decidirComoAdm(alteracao, "recusar")).toBe("RECUSADO");
    expect(await db.cadastroFiscalCliente.findUnique({ where: { pessoaId: "alvo" } })).toMatchObject({ conviteId: c.id });
    expect(await db.cadastroFiscalCliente.count()).toBe(1);
  });

  it("bloqueia CPF divergente e duplicado em outra pessoa ativa ou em outro cadastro fiscal", async () => {
    await criarPessoa("alvo");
    await criarPessoa("outra", "WIDESYS", dados.cpfCnpj);
    const c = await enviar("alvo");
    await expect(decidirComoAdm(c, "aprovar")).rejects.toThrow(/duplicidade/i);
    expect((await obter(c.id)).estado).toBe("RESPONDIDO");
    expect(await db.cadastroFiscalCliente.count()).toBe(0);
    const divergente = await enviar("outra", { ...dados, cpfCnpj: "111.444.777-35" });
    await expect(decidirComoAdm(divergente, "aprovar")).rejects.toThrow(/não corresponde/i);
    await decidirComoAdm(divergente, "recusar");
    await db.$transaction(tx => tx.pessoa.update({ where: { id: "outra" }, data: { cpfCnpj: null } }));
    await decidirComoAdm(c, "aprovar");
    const duplicada = await enviar("outra");
    await expect(decidirComoAdm(duplicada, "aprovar")).rejects.toThrow(/duplicidade/i);
    expect(await db.cadastroFiscalCliente.count()).toBe(1);
  });

  it.each(["BRISA", "WIDESYS"])("só usa os dados fiscais aprovados do proprietário %s e mantém intacta a origem", async origem => {
    await criarPessoa("alvo", origem, dados.cpfCnpj);
    const original = await pessoa("alvo");
    const c = await enviar("alvo");
    expect((await proprietarioManual(db, "alvo"))?.email).toBe("original@example.org");
    expect(await decidirComoAdm(c, "aprovar")).toBe("APROVADO");
    expect(await obter(c.id)).toMatchObject({ abertoPara: null, estado: "APROVADO", dados: null, decididoPor: adm });
    expect(await proprietarioManual(db, "alvo")).toMatchObject({
      nome: dados.nome, documento: "52998224725", email: "novo@example.org", cep: "01001000",
      logradouro: dados.endereco, numero: "10", complemento: "Sala 3", bairro: "Centro",
      cidade: "São Paulo", uf: "SP", municipio: "3550308",
    });
    expect(await pessoa("alvo")).toEqual(original);
    expect(await db.notaFiscalServico.count()).toBe(0);
    expect(await db.emissaoAluguel.count()).toBe(0);
    await db.$transaction(tx => tx.pessoa.update({ where: { id: "alvo" }, data: { nome: "Outro titular" } }));
    const invalido = await proprietarioManual(db, "alvo").catch(erro => {
      expect(erro).toBeInstanceOf(ErroFiscal);
      return null;
    });
    expect(invalido?.email).not.toBe("novo@example.org");
  });
});
