import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { lerCredenciaisPainelSicoob, salvarCredenciaisPainelSicoob, type CredenciaisPainelSicoob } from "./credenciais-painel";

it("persiste a credencial criptografada e recusa arquivo adulterado", () => {
  const pasta = mkdtempSync(join(tmpdir(), "brisa-certificado-teste-"));
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", SICOOB_CREDENCIAIS_DIR: pasta, AUTH_SECRET: "x".repeat(64) };
  const dados: CredenciaisPainelSicoob = {
    pfx: Buffer.from("certificado fictício"), senha: "senha exclusiva de teste",
    clientId: "identificador-teste", ambiente: "producao",
  };
  try {
    expect(lerCredenciaisPainelSicoob(env)).toBeNull();
    expect(() => salvarCredenciaisPainelSicoob(dados, env)).toThrow("Proteção");
    env.SICOOB_CREDENCIAIS_CHAVE = "a".repeat(64);
    expect(() => salvarCredenciaisPainelSicoob(dados, { ...env, AUTH_SECRET: env.SICOOB_CREDENCIAIS_CHAVE })).toThrow("Proteção");
    salvarCredenciaisPainelSicoob(dados, env);
    env.AUTH_SECRET = "outra-chave-de-sessao".repeat(3);
    expect(lerCredenciaisPainelSicoob(env)).toEqual(dados);
    expect(() => lerCredenciaisPainelSicoob({ ...env, SICOOB_CREDENCIAIS_CHAVE: undefined })).toThrow("indisponíveis");
    const caminho = join(pasta, "credenciais-v1.enc");
    const cifrado = readFileSync(caminho);
    expect(cifrado.includes(dados.pfx)).toBe(false);
    expect(cifrado.includes(dados.senha)).toBe(false);
    expect(cifrado.includes(dados.clientId)).toBe(false);
    cifrado[28] ^= 1;
    writeFileSync(caminho, cifrado);
    expect(() => lerCredenciaisPainelSicoob(env)).toThrow("Credenciais protegidas do Sicoob indisponíveis.");
  } finally {
    rmSync(join(pasta, "credenciais-v1.enc"), { force: true });
    rmdirSync(pasta);
  }
});

it("lê a versão anterior e separa as chaves ao salvar novamente", () => {
  const pasta = mkdtempSync(join(tmpdir(), "brisa-legado-teste-"));
  const caminho = join(pasta, "credenciais-v1.enc");
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", SICOOB_CREDENCIAIS_DIR: pasta, AUTH_SECRET: "x".repeat(64), SICOOB_CREDENCIAIS_CHAVE: "b".repeat(64) };
  const contexto = "brisa:sicoob:credenciais:v1";
  const iv = randomBytes(12);
  const chave = Buffer.from(hkdfSync("sha256", "x".repeat(64), "brisa:sicoob", contexto, 32));
  const cifra = createCipheriv("aes-256-gcm", chave, iv);
  cifra.setAAD(Buffer.from(contexto));
  const antigo = JSON.stringify({ pfx: "YWJj", senha: "teste", clientId: "teste", ambiente: "sandbox" });
  const corpo = Buffer.concat([cifra.update(antigo), cifra.final()]);
  try {
    writeFileSync(caminho, Buffer.concat([iv, cifra.getAuthTag(), corpo]));
    const dados = lerCredenciaisPainelSicoob(env)!;
    expect(dados.pfx.toString()).toEqual("abc");
    salvarCredenciaisPainelSicoob(dados, env);
    delete env.AUTH_SECRET;
    expect(lerCredenciaisPainelSicoob(env)).toEqual(dados);
  } finally {
    rmSync(caminho, { force: true });
    rmdirSync(pasta);
  }
});
