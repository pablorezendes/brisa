import "server-only";
import { prisma } from "@/lib/db";
import { escaparHtml, normalizarEmail, validarConfigCobranca } from "@/lib/comunicacoes/dominio";
import { enviarEmailResend } from "@/lib/comunicacoes/provedores";
import { chaveAutomacoesConfigurada, decifrarSegredo } from "@/lib/comunicacoes/segredos";
import { urlDocumentoFiscal } from "./focus";

type DocumentoEmail = {
  ambiente: string;
  status: string;
  referencia: string;
  numero: string | null;
  urlDocumento: string | null;
  destinatario: string;
};

type ResultadoEmailFiscal = {
  estado: "ENVIADO" | "PENDENTE" | "INCERTO" | "FALHA";
  motivo: string;
  provedorId?: string;
};

type Canal =
  | { pronto: false; motivo: string }
  | { pronto: true; remetente: string; resposta?: string; apiKey: string };

// A NFS-e usa a identidade de envio da central. A régua, os modelos de
// cobrança e a opção de WhatsApp não habilitam a automação fiscal.
async function canalFiscal(): Promise<Canal> {
  if (process.env.AUTOMACOES_ENVIO_HABILITADO !== "1") {
    return { pronto: false, motivo: "O envio de mensagens está pausado no servidor." };
  }
  if (!chaveAutomacoesConfigurada()) {
    return { pronto: false, motivo: "Configure a chave de proteção das automações no servidor." };
  }
  try {
    const salva = await prisma.configuracaoComunicacao.findUnique({
      where: { id: "cobranca" },
      select: { dados: true, emailTokenCifrado: true, atualizadoPor: true },
    });
    if (!salva?.emailTokenCifrado) {
      return { pronto: false, motivo: "Cadastre a chave do Resend em E-mail e WhatsApp." };
    }
    const config = validarConfigCobranca(JSON.parse(salva.dados));
    if (!config.emailAtivo) {
      return { pronto: false, motivo: "Ative o canal de e-mail em E-mail e WhatsApp." };
    }
    const responsavel = await prisma.usuario.findUnique({
      where: { id: salva.atualizadoPor }, select: { ativo: true, perfil: true },
    });
    if (!responsavel?.ativo || responsavel.perfil !== "ADMINISTRADOR") {
      return { pronto: false, motivo: "Um administrador ativo precisa validar a configuração de e-mail." };
    }
    const apiKey = decifrarSegredo(salva.emailTokenCifrado, "cobranca:email");
    if (apiKey.length < 10 || !/^[!-~]+$/.test(apiKey)) {
      return { pronto: false, motivo: "Confira a chave do Resend em E-mail e WhatsApp." };
    }
    return { pronto: true, remetente: config.emailRemetente, resposta: config.emailResposta || undefined, apiKey };
  } catch {
    return { pronto: false, motivo: "Confira a configuração de e-mail e a chave de proteção do servidor." };
  }
}

export async function situacaoEmailFiscal(): Promise<{ pronto: boolean; motivo: string }> {
  const canal = await canalFiscal();
  return canal.pronto ? { pronto: true, motivo: "Canal de e-mail configurado." } : canal;
}

const pendente = (motivo: string): ResultadoEmailFiscal => ({ estado: "PENDENTE", motivo });
const incerto = (): ResultadoEmailFiscal => ({
  estado: "INCERTO",
  motivo: "Não foi possível confirmar o envio. Consulte o Resend antes de tentar novamente.",
});

/** O worker reserva o envio e confirma o destinatário fiscal do tomador.
 * A chave remota reforça essa reserva, sem substituir o controle persistente. */
export async function enviarEmailFiscal(entrada: DocumentoEmail): Promise<ResultadoEmailFiscal> {
  if (entrada.ambiente !== "PRODUCAO") return pendente("O ambiente de testes não envia e-mails aos clientes.");
  if (entrada.status !== "AUTORIZADA") return pendente("Somente notas autorizadas podem ser enviadas.");
  const { numero, referencia } = entrada;
  if (!/^BRISA[a-f0-9]{32}$/.test(referencia) || !numero || !/^\d[\d./-]{0,79}$/.test(numero)) {
    return pendente("Confira o número e a referência da nota autorizada.");
  }
  const link = urlDocumentoFiscal(entrada.urlDocumento);
  if (!link || new URL(link).hostname === "homologacao.focusnfe.com.br") {
    return pendente("A nota ainda não tem um link de consulta válido para produção.");
  }
  let destinatario: string;
  try {
    destinatario = normalizarEmail(entrada.destinatario);
  } catch {
    return pendente("Confira o e-mail do tomador da nota.");
  }
  const canal = await canalFiscal();
  if (!canal.pronto) return pendente(canal.motivo);

  const assunto = `Nota fiscal de serviço nº ${numero}`;
  try {
    const resultado = await enviarEmailResend({
      apiKey: canal.apiKey, remetente: canal.remetente, resposta: canal.resposta, destinatario,
      chaveIdempotencia: `nfse/${referencia}`,
      assunto,
      texto: `Sua NFS-e nº ${numero} foi autorizada.\n\nConsulte o documento em ${link}`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#193139"><p>Sua NFS-e nº <strong>${numero}</strong> foi autorizada.</p><p><a href="${escaparHtml(link)}" style="color:#155d50">Consultar nota fiscal</a></p></div>`,
    });
    if (resultado.status === "ACEITO") {
      return { estado: "ENVIADO", motivo: "E-mail aceito pelo Resend. A entrega pode ser consultada no provedor.", provedorId: resultado.provedorId };
    }
    if (resultado.codigo === "CONFIGURACAO_EMAIL_INVALIDA") return pendente("Confira as configurações do e-mail.");
    // Um conflito de idempotência pode indicar que outra tentativa já foi aceita.
    if (resultado.codigo === "RESEND_HTTP_409") return incerto();
    if (resultado.status === "FALHA" || resultado.codigo === "RESEND_HTTP_429") {
      return { estado: "FALHA", motivo: "O Resend recusou a solicitação. Confira o canal e o destinatário." };
    }
    return incerto();
  } catch {
    return incerto();
  }
}
