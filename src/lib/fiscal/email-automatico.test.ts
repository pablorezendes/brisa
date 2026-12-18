import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cifrarSegredo } from "@/lib/comunicacoes/segredos";
import { enviarEmailFiscal, situacaoEmailFiscal } from "./email-automatico";

const db = vi.hoisted(() => ({ configuracao: vi.fn(), usuario: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  prisma: {
    configuracaoComunicacao: { findUnique: db.configuracao },
    usuario: { findUnique: db.usuario },
  },
}));

const documento = {
  ambiente: "PRODUCAO", status: "AUTORIZADA", referencia: "BRISA" + "a".repeat(32),
  numero: "2026/419", destinatario: "Cliente@destino.example",
  urlDocumento: "https://www.nfse.gov.br/consultapublica/?chave=teste&codigo=123",
};
const canal = { emailAtivo: true, emailRemetente: "notas@empresa.example", emailResposta: "atendimento@empresa.example" };
const chaveTeste = "re_chave_apenas_para_teste";
const rede = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("AUTOMACOES_ENVIO_HABILITADO", "1");
  vi.stubEnv("AUTOMACOES_CHAVE", Buffer.alloc(32, 42).toString("base64"));
  vi.stubGlobal("fetch", rede);
  db.configuracao.mockResolvedValue({
    dados: JSON.stringify(canal), emailTokenCifrado: cifrarSegredo(chaveTeste, "cobranca:email"), atualizadoPor: "admin",
  });
  db.usuario.mockResolvedValue({ perfil: "ADMINISTRADOR", ativo: true });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("envio fiscal pelo canal de e-mail da central", () => {
  it("verifica a configuração local sem expor credenciais ou chamar o provedor", async () => {
    expect(await situacaoEmailFiscal()).toEqual({ pronto: true, motivo: "Canal de e-mail configurado." });
    expect(rede).not.toHaveBeenCalled();
  });

  it("envia só o número e link seguros, uma pessoa e a mesma chave por referência", async () => {
    rede.mockImplementation(async () => Response.json({ id: "resend-41" }));
    const resposta = await enviarEmailFiscal(documento);
    expect(resposta).toMatchObject({ estado: "ENVIADO", provedorId: "resend-41" });
    expect(JSON.stringify(resposta)).not.toMatch(/chave_apenas|@|chave=teste/);
    await enviarEmailFiscal(documento);
    expect(rede).toHaveBeenCalledTimes(2);
    const [url, req] = rede.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(rede.mock.calls[1][1]).toMatchObject({ headers: req?.headers, body: req?.body });
    expect(req?.headers).toMatchObject({
      "Idempotency-Key": "nfse/" + documento.referencia, Authorization: "Bearer " + chaveTeste,
    });
    const body = JSON.parse(String(req?.body));
    expect(body).toMatchObject({
      from: canal.emailRemetente, to: ["cliente@destino.example"], reply_to: canal.emailResposta,
    });
    expect(body.subject).toContain(documento.numero);
    expect(body.text).toContain(documento.urlDocumento);
    expect(body.html).toContain('href="https://www.nfse.gov.br/consultapublica/?chave=teste&amp;codigo=123"');
    expect(req?.body).not.toMatch(/R\$|comiss|cobrança|lembrete|BRISA|chave_apenas|cpf|cnpj/i);
  });

  it.each([
    { ambiente: "HOMOLOGACAO" }, { ambiente: "TESTE" }, { status: "CANCELADA" }, { status: "INCERTA" },
    { status: "PROCESSANDO" }, { numero: null }, { numero: "99\nBcc: exemplo" }, { numero: "4<b>" },
    { referencia: "invalida" }, { urlDocumento: null }, { urlDocumento: "https://homologacao.focusnfe.com.br/teste" },
    { urlDocumento: "https://www.nfse.gov.br.evil.example/teste" }, { urlDocumento: "javascript:alert(0)" },
    { destinatario: "a@test.example,b@test.example" }, { destinatario: "" },
  ])("bloqueia antes de carregar a chave ou chamar o provedor para %j", async alteracoes => {
    expect((await enviarEmailFiscal({ ...documento, ...alteracoes })).estado).toBe("PENDENTE");
    expect(db.configuracao).not.toHaveBeenCalled();
    expect(rede).not.toHaveBeenCalled();
  });

  it("respeita pausa global, credencial indisponível e permissão revogada mesmo após o diagnóstico", async () => {
    expect((await situacaoEmailFiscal()).pronto).toBe(true);
    vi.stubEnv("AUTOMACOES_ENVIO_HABILITADO", "0");
    expect((await enviarEmailFiscal(documento)).estado).toBe("PENDENTE");
    vi.stubEnv("AUTOMACOES_ENVIO_HABILITADO", "1");
    db.usuario.mockResolvedValueOnce({ perfil: "ADMINISTRADOR", ativo: false });
    expect((await enviarEmailFiscal(documento)).estado).toBe("PENDENTE");
    db.usuario.mockResolvedValueOnce({ perfil: "FINANCEIRO", ativo: true });
    expect((await enviarEmailFiscal(documento)).estado).toBe("PENDENTE");
    vi.stubEnv("AUTOMACOES_CHAVE", Buffer.alloc(32, 43).toString("base64"));
    expect((await situacaoEmailFiscal()).pronto).toBe(false);
    expect((await enviarEmailFiscal(documento)).estado).toBe("PENDENTE");
    expect(rede).not.toHaveBeenCalled();
  });

  it("não tenta enviar com canal pausado, remetente inválido ou configuração ausente", async () => {
    for (const config of [null, {}, { ...canal, emailAtivo: false }, { ...canal, emailRemetente: "endereço inválido" }]) {
      db.configuracao.mockResolvedValueOnce(config && {
        dados: JSON.stringify(config), emailTokenCifrado: cifrarSegredo(chaveTeste, "cobranca:email"), atualizadoPor: "admin",
      });
      expect((await enviarEmailFiscal(documento)).estado).toBe("PENDENTE");
    }
    expect(rede).not.toHaveBeenCalled();
  });

  it.each([
    [200, "INCERTO"], [409, "INCERTO"], [408, "INCERTO"], [500, "INCERTO"], [403, "FALHA"], [429, "FALHA"],
  ])("classifica HTTP %s sem ID de envio como %s, sem repetir nem expor o retorno", async (status, estado) => {
    rede.mockResolvedValue(Response.json({ erro: chaveTeste }, { status }));
    const resposta = await enviarEmailFiscal(documento);
    expect(resposta.estado).toBe(estado);
    expect(JSON.stringify(resposta)).not.toContain(chaveTeste);
    expect(rede).toHaveBeenCalledTimes(1);
  });

  it("interrupção durante o POST requer conferência, sem reenvio cego", async () => {
    rede.mockRejectedValue(new Error(chaveTeste + documento.destinatario));
    const resposta = await enviarEmailFiscal(documento);
    expect(resposta.estado).toBe("INCERTO");
    expect(JSON.stringify(resposta)).not.toMatch(/chave_apenas|@/);
    expect(rede).toHaveBeenCalledTimes(1);
  });
});
