import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cifrarSegredo } from "@/lib/comunicacoes/segredos";
import { canaisConvite, enviarConvite, mensagemConvite, podeCompartilhar } from "./envio";

const db = vi.hoisted(() => ({ config: vi.fn(), usuario: vi.fn(), contatos: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  prisma: {
    configuracaoComunicacao: { findUnique: db.config },
    usuario: { findUnique: db.usuario },
    contatoCobranca: { findMany: db.contatos },
  },
}));

const rede = vi.fn<typeof fetch>();
const pessoaChave = "WIDESYS:PESSOA:exemplo";
const contato = { pessoaChave, autorizado: true };
const segredo = "A_9-" + "x".repeat(39);
const link = "https://brisa.tescod.com/atualizar-cadastro#" + segredo;
const email = { canal: "EMAIL" as const, destino: "Cliente@Exemplo.test", pessoaChave, link, chave: "registro-exemplo" };
const whatsapp = { ...email, canal: "WHATSAPP" as const, destino: "(62) 99999-0000" };
const identificador = "wamid.exemplo999";
const config = {
  emailAtivo: true, emailRemetente: "brisa@exemplo.test", emailResposta: "atendimento@exemplo.test",
  whatsappAtivo: true, whatsappNumero: "11999990000", whatsappPhoneNumberId: "123456",
  whatsappTemplate: "cobranca_teste", whatsappTemplateAprovado: true,
};

function central(dados = config) {
  return {
    atualizadoPor: "admin", dados: JSON.stringify(dados),
    emailTokenCifrado: cifrarSegredo("resend_ficticio", "cobranca:email"),
    whatsappTokenCifrado: cifrarSegredo("meta_ficticio", "cobranca:whatsapp"),
  };
}

beforeEach(() => {
  vi.stubGlobal("fetch", rede);
  vi.stubEnv("AUTOMACOES_ENVIO_HABILITADO", "1");
  vi.stubEnv("AUTOMACOES_CHAVE", Buffer.alloc(32, 42).toString("base64"));
  vi.stubEnv("WHATSAPP_API_VERSION", "v23.0");
  vi.stubEnv("WHATSAPP_TEMPLATE_CADASTRO", "cadastro_exemplo");
  db.config.mockResolvedValue(central());
  db.usuario.mockResolvedValue({ ativo: true, perfil: "ADMINISTRADOR" });
  db.contatos.mockResolvedValue([contato]);
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("configuração dos convites", () => {
  it("consulta os canais sem transmitir nem revelar segredos e revalida o administrador a cada envio", async () => {
    expect(await canaisConvite()).toEqual({ email: true, whatsapp: true });
    db.usuario.mockResolvedValueOnce({ perfil: "ADMINISTRADOR", ativo: false });
    expect((await enviarConvite(email)).estado).toBe("FALHA");
    db.usuario.mockResolvedValue({ perfil: "FINANCEIRO", ativo: true });
    expect((await enviarConvite(whatsapp)).estado).toBe("FALHA");
    expect(await canaisConvite()).toEqual({ email: false, whatsapp: false });
    expect(rede).not.toHaveBeenCalled();
  });

  it.each(["AUTOMACOES_ENVIO_HABILITADO", "AUTOMACOES_CHAVE"])("interrompe os dois canais sem %s", async nome => {
    vi.stubEnv(nome, undefined);
    expect(await canaisConvite()).toEqual({ email: false, whatsapp: false });
    expect((await enviarConvite(email)).estado).toBe("FALHA");
    expect((await enviarConvite(whatsapp)).estado).toBe("FALHA");
    expect(rede).not.toHaveBeenCalled();
  });

  it("bloqueia apenas o canal desligado ou com credencial inválida", async () => {
    db.config.mockResolvedValueOnce(central({ ...config, emailAtivo: false }));
    expect(await canaisConvite()).toEqual({ email: false, whatsapp: true });
    db.config.mockResolvedValueOnce(central({ ...config, whatsappAtivo: false }));
    expect((await enviarConvite(whatsapp)).estado).toBe("FALHA");
    db.config.mockResolvedValueOnce({ ...central(), whatsappTokenCifrado: central().emailTokenCifrado });
    expect(await canaisConvite()).toEqual({ email: true, whatsapp: false });
    db.config.mockResolvedValueOnce({ ...central(), emailTokenCifrado: null });
    expect((await enviarConvite(email)).estado).toBe("FALHA");
    expect(rede).not.toHaveBeenCalled();
  });

  it.each([undefined, config.whatsappTemplate, "convite/errado", "A"])("recusa modelo ausente, de cobrança ou inválido (%s)", async nome => {
    vi.stubEnv("WHATSAPP_TEMPLATE_CADASTRO", nome);
    expect(await canaisConvite()).toEqual({ email: true, whatsapp: false });
    expect((await enviarConvite(whatsapp)).estado).toBe("FALHA");
    expect(rede).not.toHaveBeenCalled();
  });
});

describe("destinatário e consentimento", () => {
  it("permite compartilhamento sem histórico, mas a API do WhatsApp exige autorização registrada", async () => {
    db.contatos.mockResolvedValue([]);
    expect(await podeCompartilhar("WHATSAPP", whatsapp.destino, pessoaChave)).toBe(true);
    expect((await enviarConvite(whatsapp)).estado).toBe("FALHA");
    expect(rede).not.toHaveBeenCalled();
    rede.mockResolvedValue(Response.json({ id: "email-1" }));
    expect((await enviarConvite(email)).estado).toBe("ACEITO");
  });

  it.each([
    { contatos: [{ ...contato, autorizado: false }] },
    { contatos: [{ ...contato, pessoaChave: "BRISA:PESSOA:outra" }] },
    { contatos: [contato, { ...contato, pessoaChave: "WIDESYS:PESSOA:outra" }] },
  ])("bloqueia revogação, titular diferente ou destino compartilhado (caso %$)", async ({ contatos }) => {
    db.contatos.mockResolvedValue(contatos);
    for (const convite of [email, whatsapp]) {
      expect(await podeCompartilhar(convite.canal, convite.destino, pessoaChave)).toBe(false);
      expect((await enviarConvite(convite)).estado).toBe("FALHA");
    }
    expect(rede).not.toHaveBeenCalled();
  });

  it("consulta o endereço normalizado sem filtrar revogações e bloqueia na indisponibilidade do banco", async () => {
    await podeCompartilhar("WHATSAPP", whatsapp.destino, pessoaChave);
    expect(db.contatos.mock.calls[0][0].where).toEqual({ destino: "5562999990000", canal: "WHATSAPP" });
    db.contatos.mockRejectedValue(new Error(link));
    expect(await podeCompartilhar("EMAIL", email.destino, pessoaChave)).toBe(false);
    const resposta = await enviarConvite(email);
    expect(resposta.estado).toBe("FALHA");
    expect(JSON.stringify(resposta)).not.toContain(segredo);
    expect(rede).not.toHaveBeenCalled();
  });

  it("recusa lista, ramal, telefone estrangeiro e chave ausente", async () => {
    for (const entrada of [
      { ...email, destino: "a@exemplo.test,b@exemplo.test" }, { ...whatsapp, destino: "+1 800 111 2222" },
      { ...whatsapp, destino: whatsapp.destino + " x 123" }, { ...email, chave: "" }, { ...whatsapp, pessoaChave: "" },
    ]) expect((await enviarConvite(entrada)).estado).toBe("FALHA");
    expect(rede).not.toHaveBeenCalled();
  });

  it("recusa convites fora do domínio, rota ou fragmento permitidos antes de acessar credenciais", async () => {
    for (const url of [link.slice(0, -1), link + "x", link.replace("#", "?"), link.replace("https:", "http:"),
      link.replace(".com/", ".com.falso/"), link.replace("/atualizar-cadastro", "/outra"), link + "\n"]) {
      expect(() => mensagemConvite(url)).toThrow("Link de atualização inválido.");
      expect((await enviarConvite({ ...email, link: url })).estado).toBe("FALHA");
    }
    expect(db.config).not.toHaveBeenCalled();
    expect(rede).not.toHaveBeenCalled();
  });
});

describe("conteúdo e resposta individual", () => {
  it("usa o mesmo texto no compartilhamento e no e-mail, sem expor identificadores na chave de idempotência", async () => {
    rede.mockImplementation(async () => Response.json({ id: "email-2" }));
    const resposta = await enviarConvite(email);
    expect(resposta).toMatchObject({ estado: "ACEITO", provedorId: "email-2" });
    await enviarConvite(email);
    const [url, req] = rede.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(req?.headers).toMatchObject({
      Authorization: "Bearer resend_ficticio", "Idempotency-Key": expect.stringMatching(/^cadastro\/[a-f0-9]{64}$/),
    });
    expect(rede.mock.calls[1][1]?.headers).toEqual(req?.headers);
    expect(JSON.parse(String(req?.body))).toMatchObject({
      from: config.emailRemetente, to: ["cliente@exemplo.test"], reply_to: config.emailResposta,
      text: mensagemConvite(link), html: expect.stringContaining(`href="${link}"`),
    });
    expect(JSON.stringify(resposta)).not.toContain(segredo);
  });

  it("usa o modelo específico com apenas o link como variável posicional pt_BR", async () => {
    rede.mockResolvedValue(Response.json({ messages: [{ id: identificador }] }));
    expect(await enviarConvite(whatsapp)).toMatchObject({ estado: "ACEITO", provedorId: identificador });
    const [url, req] = rede.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v23.0/123456/messages");
    expect(req).toMatchObject({ method: "POST", cache: "no-store", redirect: "error", headers: { Authorization: "Bearer meta_ficticio" } });
    expect(JSON.parse(String(req?.body))).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", to: "5562999990000", type: "template",
      template: { name: "cadastro_exemplo", language: { code: "pt_BR" },
        components: [{ type: "body", parameters: [{ type: "text", text: link }] }] },
    });
  });

  it.each([[200, "INCERTO"], [408, "INCERTO"], [409, "INCERTO"], [500, "INCERTO"], [403, "FALHA"], [429, "FALHA"]])(
    "classifica HTTP %i sem confirmação como %s e não repete", async (status, estado) => {
      rede.mockImplementation(async () => Response.json({ erro: link }, { status: Number(status) }));
      for (const entrada of [email, whatsapp]) {
        const resultado = await enviarConvite(entrada);
        expect(resultado.estado).toBe(estado);
        expect(JSON.stringify(resultado)).not.toContain(segredo);
      }
      expect(rede).toHaveBeenCalledTimes(2);
    },
  );

  it("não repete na falha de rede nem expõe segredos recebidos na resposta", async () => {
    rede.mockRejectedValueOnce(new Error(link)).mockRejectedValueOnce(new Error(link))
      .mockResolvedValueOnce(Response.json({ id: segredo }))
      .mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid." + segredo }] }))
      .mockResolvedValueOnce(Response.json({ messages: [{ id: identificador }], texto: "x".repeat(65536) }));
    for (const entrada of [email, whatsapp, email, whatsapp, whatsapp]) {
      const resposta = await enviarConvite(entrada);
      expect(resposta.estado).toBe("INCERTO");
      expect(JSON.stringify(resposta)).not.toContain(segredo);
    }
    expect(rede).toHaveBeenCalledTimes(5);
  });
});
