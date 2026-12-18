import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { escaparHtml, normalizarEmail, normalizarTelefoneBR, validarConfigCobranca } from "@/lib/comunicacoes/dominio";
import { enviarEmailResend, versaoApiWhatsApp } from "@/lib/comunicacoes/provedores";
import { chaveAutomacoesConfigurada, decifrarSegredo } from "@/lib/comunicacoes/segredos";

type Canal = "EMAIL" | "WHATSAPP";
type Convite = { canal: Canal; destino: string; pessoaChave: string; link: string; chave: string };
type Resultado = { estado: "ACEITO" | "INCERTO" | "FALHA"; motivo: string; provedorId?: string };
type Canais = {
  email?: { remetente: string; resposta?: string; apiKey: string };
  whatsapp?: { endpoint: string; template: string; token: string };
};

function validarLink(link: string) {
  if (typeof link !== "string" || !/^https:\/\/brisa\.tescod\.com\/atualizar-cadastro#[A-Za-z0-9_-]{43}$/.test(link)) {
    throw new Error("Link de atualização inválido.");
  }
}

export function mensagemConvite(link: string): string {
  validarLink(link);
  return [
    "Olá! A Brisa solicita que você confira e atualize seus dados cadastrais.",
    link,
    "Este link é pessoal. Não o encaminhe. A Brisa não solicita senhas, códigos bancários ou pagamentos para atualizar seu cadastro.",
    "Se não reconhecer esta solicitação, ignore a mensagem e entre em contato com a Brisa pelos canais habituais.",
  ].join("\n\n");
}

function normalizarDestino(canal: Canal, destino: string) {
  if (canal === "EMAIL") return normalizarEmail(destino);
  if (canal === "WHATSAPP") return normalizarTelefoneBR(destino);
  throw new Error("Canal inválido.");
}

export async function verificarContato(canal: Canal, destino: string, pessoaChave: string, tx: Pick<typeof prisma, "contatoCobranca"> = prisma) {
  if (!/^(BRISA|WIDESYS):PESSOA:[^:\s]{1,128}$/.test(pessoaChave)) return "BLOQUEADO";
  // Consultar também os revogados. O webhook SAIR desautoriza o destino na central.
  const contatos = await tx.contatoCobranca.findMany({
    where: { canal, destino }, select: { pessoaChave: true, autorizado: true }, take: 2,
  });
  if (!contatos.length) return "SEM_REGISTRO";
  if (contatos.length !== 1 || contatos[0].pessoaChave !== pessoaChave || !contatos[0].autorizado) return "BLOQUEADO";
  return "AUTORIZADO";
}

export async function podeCompartilhar(canal: Canal, destino: string, pessoaChave: string): Promise<boolean> {
  try {
    return await verificarContato(canal, normalizarDestino(canal, destino), pessoaChave) !== "BLOQUEADO";
  } catch { return false; }
}

function credencial(cifrada: string | null, canal: "email" | "whatsapp") {
  if (!cifrada) return;
  try {
    const token = decifrarSegredo(cifrada, "cobranca:" + canal);
    if (/^[!-~]{10,16384}$/.test(token)) return token;
  } catch { /* Uma credencial inválida não desativa o outro canal. */ }
}

async function configuracao(canal?: Canal): Promise<Canais> {
  if (process.env.AUTOMACOES_ENVIO_HABILITADO !== "1" || !chaveAutomacoesConfigurada()) return {};
  const salva = await prisma.configuracaoComunicacao.findUnique({
    where: { id: "cobranca" },
    select: { atualizadoPor: true, dados: true, emailTokenCifrado: true, whatsappTokenCifrado: true },
  });
  if (!salva) return {};
  const usuario = await prisma.usuario.findUnique({ where: { id: salva.atualizadoPor }, select: { ativo: true, perfil: true } });
  if (!usuario?.ativo || usuario.perfil !== "ADMINISTRADOR") return {};
  const config = validarConfigCobranca(JSON.parse(salva.dados));
  const canais: Canais = {};
  if (canal !== "WHATSAPP" && config.emailAtivo) {
    const apiKey = credencial(salva.emailTokenCifrado, "email");
    if (apiKey) canais.email = { apiKey, remetente: config.emailRemetente, resposta: config.emailResposta || undefined };
  }
  if (canal !== "EMAIL" && config.whatsappAtivo) {
    const template = process.env.WHATSAPP_TEMPLATE_CADASTRO;
    if (!template || !/^[a-z0-9_]{1,512}$/.test(template) || template === config.whatsappTemplate) return canais;
    const token = credencial(salva.whatsappTokenCifrado, "whatsapp");
    if (token) {
      try {
        const endpoint = `https://graph.facebook.com/${versaoApiWhatsApp()}/${config.whatsappPhoneNumberId}/messages`;
        canais.whatsapp = { endpoint, token, template };
      } catch { /* Versão da API ausente ou inválida. */ }
    }
  }
  return canais;
}

export async function canaisConvite(): Promise<{ email: boolean; whatsapp: boolean }> {
  try {
    const canais = await configuracao();
    return { email: !!canais.email, whatsapp: !!canais.whatsapp };
  } catch { return { email: false, whatsapp: false }; }
}

const falha = (motivo: string): Resultado => ({ estado: "FALHA", motivo });
const incerto = (): Resultado => ({ estado: "INCERTO", motivo: "Confira a tentativa no provedor antes de fazer outro envio." });

// Não persistir respostas completas ou identificadores que reproduzam o segredo do convite.
function aceito(id: string, link: string): Resultado {
  if (id.includes(link.slice(-43))) return incerto();
  return { estado: "ACEITO", motivo: "Convite aceito pelo provedor. Entrega ainda não confirmada.", provedorId: id };
}

async function lerIdMeta(resposta: Response): Promise<string | undefined> {
  const limite = 64 * 1024;
  if (!resposta.body || Number(resposta.headers.get("content-length")) > limite) return;
  const reader = resposta.body.getReader();
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > limite) { await reader.cancel(); return; }
      partes.push(value);
    }
  } finally { reader.releaseLock(); }
  const mensagens = JSON.parse(Buffer.concat(partes).toString("utf8"))?.messages;
  if (!Array.isArray(mensagens) || mensagens.length !== 1) return;
  const id = mensagens[0]?.id;
  if (typeof id === "string" && /^wamid\.[A-Za-z0-9._=+/-]{1,294}$/.test(id)) return id;
}

/** O chamador reserva uma única tentativa por convite e canal. Sem repetição automática. */
export async function enviarConvite({ canal, destino, pessoaChave, link, chave }: Convite): Promise<Resultado> {
  let texto: string;
  let canais: Canais;
  try {
    texto = mensagemConvite(link);
    destino = normalizarDestino(canal, destino);
    if (typeof chave !== "string" || !chave.trim() || chave.length > 256) return falha("Convite inválido.");
    canais = await configuracao(canal);
    if (canal === "EMAIL" ? !canais.email : !canais.whatsapp) return falha("Confira o canal de envio e a configuração da central.");
    const contato = await verificarContato(canal, destino, pessoaChave);
    if (contato === "BLOQUEADO") return falha("Confira a autorização do contato e seu vínculo com a pessoa.");
    if (canal === "WHATSAPP" && contato !== "AUTORIZADO") return falha("Registre a autorização para esse WhatsApp na central.");
  } catch { return falha("Não foi possível validar o convite, o contato e as configurações de envio."); }

  try {
    if (canal === "EMAIL" && canais.email) {
      const html = texto.split("\n\n").map(p => p === link
        ? `<p><a href="${escaparHtml(link)}">Conferir e atualizar meus dados</a></p>`
        : `<p>${escaparHtml(p)}</p>`).join("");
      const r = await enviarEmailResend({
        ...canais.email, destinatario: destino, assunto: "Atualização de cadastro · Brisa", texto, html,
        chaveIdempotencia: "cadastro/" + createHash("sha256").update(chave).digest("hex"),
      });
      if (r.status === "ACEITO") return aceito(r.provedorId, link);
      if (r.codigo === "RESEND_HTTP_409") return incerto();
      if (r.status === "FALHA" || r.codigo === "RESEND_HTTP_429") return falha("O Resend recusou o convite. Confira o canal e o destinatário.");
      return incerto();
    }
    const meta = canais.whatsapp;
    if (!meta || canal !== "WHATSAPP") return falha("WhatsApp indisponível.");
    // Modelo de cadastro aprovado com uma única variável de corpo, sem dados financeiros.
    const resposta = await fetch(meta.endpoint, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${meta.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", recipient_type: "individual", to: destino, type: "template",
        template: { name: meta.template, language: { code: "pt_BR" },
          components: [{ type: "body", parameters: [{ type: "text", text: link }] }] },
      }),
    });
    if (resposta.status >= 500 || resposta.status === 408 || resposta.status === 409) return incerto();
    if (!resposta.ok) return falha("A Meta recusou o convite. Confira o canal, o modelo e o destinatário.");
    const id = await lerIdMeta(resposta);
    return id ? aceito(id, link) : incerto();
  } catch { return incerto(); }
}
