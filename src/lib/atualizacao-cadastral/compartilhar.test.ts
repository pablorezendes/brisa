import { PrismaClient } from "@prisma/client";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { hashFiscal } from "../fiscal/dominio";
import { abrirConvite, ErroConvite, hash } from "./convites";
import { identidade } from "./dados";
import { contatosConvite, despacharConvite } from "./compartilhar";
import { canaisConvite, enviarConvite } from "./envio";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("./envio", async original => ({
  ...await original<typeof import("./envio")>(), canaisConvite: vi.fn(), enviarConvite: vi.fn(),
}));

const pasta = mkdtempSync(join(tmpdir(), "brisa-compartilhar-"));
const banco = join(pasta, "sintetico.db");
const db = new PrismaClient({ datasources: { db: { url: "file:" + banco.replaceAll("\\", "/") } } });
const origem = { origem: "WIDESYS", legadoId: "123", snapshot: "{}", snapshotHash: "teste" };
const pessoa = { ...origem, id: "pessoa", nome: "Pessoa de Teste", nomeNorm: "PESSOA DE TESTE", cpfCnpj: null };
const pessoaChave = "WIDESYS:PESSOA:pessoa";
const email = "contato@destino.test";
const telefone = "5562999990000";
const envio = vi.mocked(enviarConvite);
const aceito = { estado: "ACEITO" as const, motivo: "Convite aceito.", provedorId: "exemplo" };
const contatos = () => contatosConvite(db, pessoa.id);
const abrir = () => db.$transaction(tx => abrirConvite(tx, pessoa.id, "criador"));
const entrada = (conviteId: string) => ({
  conviteId, pessoaId: pessoa.id, usuarioId: "admin", canal: "EMAIL" as const, destinoHash: hash(email),
});
const aprovado = {
  nome: "Pessoa de Teste", cpfCnpj: "52998224725", email: "Novo@Exemplo.test", telefone: "(11) 99999-0000",
  cep: "01001000", cidade: "São Paulo", uf: "SP", endereco: "Rua de Teste", numeroEndereco: "1", bairro: "Centro",
};

beforeAll(async () => {
  vi.stubEnv("AUTH_SECRET", "chave-temporaria-ficticia-para-testes-locais");
  vi.stubEnv("APP_PUBLIC_URL", "https://brisa.tescod.com");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Rede desativada em teste")));
  await criarSchemaSinteticoDespesas(db);
});

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(canaisConvite).mockResolvedValue({ email: true, whatsapp: true });
  envio.mockResolvedValue(aceito);
  await db.$transaction([
    db.envioConviteCadastro.deleteMany(), db.contatoCobranca.deleteMany(), db.cadastroFiscalCliente.deleteMany(),
    db.conviteAtualizacao.deleteMany(), db.complementoFiscal.deleteMany(), db.pessoaEmail.deleteMany(),
    db.pessoaTelefone.deleteMany(), db.locatario.deleteMany(), db.pessoa.deleteMany(), db.usuario.deleteMany(),
    db.usuario.createMany({ data: ["admin", "criador"].map(id => ({
      id, nome: id, usuario: id, perfil: "ADMINISTRADOR", senhaHash: "inutilizavel",
    })) }),
    db.pessoa.create({ data: {
      ...pessoa, emails: { create: { ...origem, email: "Contato@destino.test", emailNorm: email } },
      telefones: { create: { ...origem, telefone: "(62) 99999-0000", telefoneNorm: telefone } },
    } }),
  ]);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await db.$disconnect();
  for (const ext of ["", "-journal", "-wal", "-shm"]) rmSync(banco + ext, { force: true });
  rmdirSync(pasta);
});

describe("contatos para atualização cadastral", () => {
  it("normaliza o contato único e reconhece o locatário vinculado, sem escolher números ambíguos", async () => {
    expect(await contatos()).toEqual({ email, whatsapp: telefone, pessoaChave });
    await db.locatario.create({ data: { id: "loc", pessoaId: pessoa.id, nome: "Pessoa", nomeNorm: "PESSOA" } });
    await db.pessoaTelefone.create({ data: { ...origem, pessoaId: pessoa.id, telefone: "11999990000", telefoneNorm: "11999990000" } });
    expect(await contatos()).toEqual({ email, whatsapp: "", pessoaChave: "BRISA:PESSOA:loc" });
    await db.pessoaTelefone.updateMany({ where: { telefoneNorm: telefone }, data: { principal: true } });
    await db.pessoaEmail.updateMany({ data: { email: "email inválido" } });
    expect(await contatos()).toMatchObject({ email: "", whatsapp: telefone });
  });

  it("só preenche lacuna com complemento da identidade correta", async () => {
    const chave = "PESSOA:" + pessoa.id;
    await db.complementoFiscal.create({ data: {
      chave, identidade: hashFiscal([chave, pessoa.legadoId, pessoa.nome, pessoa.cpfCnpj]),
      dados: JSON.stringify({ email: "Fiscal@destino.test" }), atualizadoPor: "admin",
    } });
    expect((await contatos()).email).toBe(email);
    await db.pessoaEmail.deleteMany();
    expect((await contatos()).email).toBe("fiscal@destino.test");
    await db.pessoa.update({ where: { id: pessoa.id }, data: { nome: "Mudou" } });
    expect((await contatos()).email).toBe("");
  });

  it("usa a aprovação atual e não reaproveita telefone omitido nem contato de outra identidade", async () => {
    await db.cadastroFiscalCliente.create({ data: {
      pessoaId: pessoa.id, identidade: identidade(pessoa), documento: aprovado.cpfCnpj, conviteId: "teste",
      aprovadoPor: "admin", dados: JSON.stringify(aprovado),
    } });
    expect(await contatos()).toEqual({ email: "novo@exemplo.test", whatsapp: "5511999990000", pessoaChave });
    await db.cadastroFiscalCliente.updateMany({ data: { dados: JSON.stringify({ ...aprovado, telefone: "" }) } });
    expect((await contatos()).whatsapp).toBe("");
    await db.cadastroFiscalCliente.updateMany({ data: { identidade: "antiga" } });
    expect(await contatos()).toEqual({ email, whatsapp: telefone, pessoaChave });
  });
});

describe("reserva e entrega dos convites", () => {
  it("reserva antes do provedor e não persiste dados do convite ou destino no envio", async () => {
    const convite = await abrir();
    envio.mockImplementationOnce(async pedido => {
      const r = await db.envioConviteCadastro.findFirstOrThrow();
      expect(r).toMatchObject({ conviteId: convite.id, usuarioId: "admin", canal: "EMAIL", destinoHash: hash(email), id: pedido.chave, estado: "ENVIANDO" });
      expect(pedido).toMatchObject({ pessoaChave, destino: email, canal: "EMAIL" });
      expect(hash(new URL(pedido.link).hash.slice(1))).toBe(convite.tokenHash);
      return aceito;
    });
    await expect(despacharConvite(db, entrada(convite.id))).resolves.toBe(aceito.motivo);
    const r = await db.envioConviteCadastro.findFirstOrThrow();
    expect(r).toMatchObject({ estado: "ACEITO", provedorId: aceito.provedorId });
    expect(JSON.stringify(r)).not.toMatch(/@|atualizar-cadastro/);
    expect((await db.conviteAtualizacao.findFirstOrThrow()).estado).toBe("ABERTO");
  });

  it("duas solicitações concorrentes fazem apenas uma chamada", async () => {
    const pedido = entrada((await abrir()).id);
    const res = await Promise.allSettled([despacharConvite(db, pedido), despacharConvite(db, pedido)]);
    expect(res.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(envio).toHaveBeenCalledTimes(1);
    expect(await db.envioConviteCadastro.count()).toBe(1);
  });

  it("exige autorização do titular para WhatsApp e permite uma tentativa por canal", async () => {
    const pedido = entrada((await abrir()).id);
    const whats = { ...pedido, canal: "WHATSAPP" as const, destinoHash: hash(telefone) };
    await expect(despacharConvite(db, whats)).rejects.toThrow(/autorização/);
    await db.contatoCobranca.create({ data: {
      pessoaChave, destino: telefone, canal: "WHATSAPP", evidencia: "teste", revisadoPor: "admin", autorizado: false,
    } });
    await expect(despacharConvite(db, whats)).rejects.toThrow(/revogado/);
    expect(await db.envioConviteCadastro.count()).toBe(0);
    await db.contatoCobranca.updateMany({ data: { autorizado: true } });
    await despacharConvite(db, whats);
    await despacharConvite(db, pedido);
    await expect(despacharConvite(db, whats)).rejects.toThrow(ErroConvite);
    expect(envio).toHaveBeenCalledTimes(2);
  });

  it("recusa antes da reserva se mudou o destino, o canal, o administrador, o titular ou a validade", async () => {
    const pedido = entrada((await abrir()).id);
    vi.mocked(canaisConvite).mockResolvedValueOnce({ email: false, whatsapp: false });
    await expect(despacharConvite(db, pedido)).rejects.toThrow(/indisponível/);
    await expect(despacharConvite(db, { ...pedido, pessoaId: "outra" })).rejects.toThrow(ErroConvite);
    await expect(despacharConvite(db, { ...pedido, destinoHash: hash("outro@destino.test") })).rejects.toThrow(/contato/);
    await db.usuario.update({ where: { id: "admin" }, data: { perfil: "FINANCEIRO" } });
    await expect(despacharConvite(db, pedido)).rejects.toThrow(/administrador/);
    await db.usuario.update({ where: { id: "admin" }, data: { perfil: "ADMINISTRADOR" } });
    await db.usuario.update({ where: { id: "criador" }, data: { ativo: false } });
    await expect(despacharConvite(db, pedido)).rejects.toThrow(ErroConvite);
    await db.usuario.update({ where: { id: "criador" }, data: { ativo: true } });
    await db.conviteAtualizacao.updateMany({ data: { expiraEm: new Date(0) } });
    await expect(despacharConvite(db, pedido)).rejects.toThrow(ErroConvite);
    expect(envio).not.toHaveBeenCalled();
    expect(await db.envioConviteCadastro.count()).toBe(0);
  });

  it("aplica limite móvel por destino somando convites distintos e tentativas inconclusivas", async () => {
    const pedido = entrada((await abrir()).id);
    await db.envioConviteCadastro.createMany({ data: ["ACEITO", "INCERTO", "ENVIANDO"].map(estado => ({
      estado, usuarioId: "admin", conviteId: "antigo-" + estado, canal: "EMAIL", destinoHash: hash(email),
    })) });
    await expect(despacharConvite(db, pedido)).rejects.toThrow(/24 horas/);
    expect(envio).not.toHaveBeenCalled();
    await db.envioConviteCadastro.updateMany({ where: { estado: "ACEITO" }, data: { criadoEm: new Date(0) } });
    await despacharConvite(db, pedido);
    expect(envio).toHaveBeenCalledTimes(1);
  });

  it.each(["FALHA", "INCERTO", "EXCECAO"] as const)("não reenvia após %s", async estado => {
    const pedido = entrada((await abrir()).id);
    if (estado === "EXCECAO") envio.mockRejectedValueOnce(new Error("dados do provedor"));
    else envio.mockResolvedValueOnce({ estado, motivo: "Verifique o envio." });
    await expect(despacharConvite(db, pedido)).rejects.toThrow(ErroConvite);
    const r = await db.envioConviteCadastro.findFirstOrThrow();
    expect(r.estado).toBe(estado === "FALHA" ? estado : "INCERTO");
    expect(r.provedorId).toBeNull();
    await expect(despacharConvite(db, pedido)).rejects.toThrow(/tentativa/);
    expect(envio).toHaveBeenCalledTimes(1);
  });
});
