import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { normalizarEmail, normalizarTelefoneBR } from "../comunicacoes/dominio";
import { completarLacunas, emailPrincipal } from "../fiscal/complementos";
import { ErroConvite, hash, linkDisponivel, pessoaDisponivel } from "./convites";
import { conferirDocumento, identidade, lerDados } from "./dados";
import { canaisConvite, enviarConvite, verificarContato } from "./envio";

type Entrada = {
  pessoaId: string; conviteId: string; usuarioId: string;
  canal: "EMAIL" | "WHATSAPP"; destinoHash: string;
};

function normalizado(valor: string | null, validar: (s: string) => string) {
  try { return valor ? validar(valor) : ""; }
  catch { return ""; }
}

/** Respostas ainda não aprovadas nunca são usadas para entregar um convite. */
export async function contatosConvite(tx: Prisma.TransactionClient, pessoaId: string) {
  const p = await pessoaDisponivel(tx, pessoaId);
  const pessoaChave = p.locatario ? "BRISA:PESSOA:" + p.locatario.id
    : (p.origem === "WIDESYS" ? "WIDESYS" : "BRISA") + ":PESSOA:" + p.id;
  const aprovado = await tx.cadastroFiscalCliente.findUnique({ where: { pessoaId } });
  if (aprovado && aprovado.identidade === identidade(p)) {
    try {
      const dados = lerDados(aprovado.dados);
      if (dados.cpfCnpj === aprovado.documento && conferirDocumento(p, dados.cpfCnpj)) {
        return { email: dados.email, whatsapp: dados.telefone, pessoaChave };
      }
    } catch { /* Um cadastro aprovado inconsistente não autoriza outro destino. */ }
    return { email: "", whatsapp: "", pessoaChave };
  }
  const original = await completarLacunas(tx, { ...p, email: emailPrincipal(p.emails) });
  const telefones = p.telefones.length === 1 ? p.telefones : p.telefones.filter(t => t.principal);
  return {
    email: normalizado(original.email, normalizarEmail),
    whatsapp: telefones.length === 1 ? normalizado(telefones[0].telefone, normalizarTelefoneBR) : "",
    pessoaChave,
  };
}

async function reservar(db: PrismaClient, { pessoaId, conviteId, usuarioId, destinoHash, canal }: Entrada) {
  if (canal !== "EMAIL" && canal !== "WHATSAPP") throw new ErroConvite("Canal inválido.");
  const canais = await canaisConvite();
  if (!(canal === "EMAIL" ? canais.email : canais.whatsapp))
    throw new ErroConvite("Canal indisponível. Confira a configuração na central.");

  return db.$transaction(async tx => {
    const operador = await tx.usuario.findUnique({ where: { id: usuarioId }, select: { ativo: true, perfil: true } });
    if (!operador?.ativo || operador.perfil !== "ADMINISTRADOR") throw new ErroConvite("Acesso restrito ao administrador ativo.");
    const convite = await tx.conviteAtualizacao.findUnique({ where: { id: conviteId } });
    const link = convite?.pessoaId === pessoaId && await linkDisponivel(tx, convite);
    if (!link) throw new ErroConvite("Convite indisponível. Atualize a página e confira o cadastro.");
    if (!link.startsWith("https://brisa.tescod.com/atualizar-cadastro#"))
      throw new ErroConvite("O envio pelo provedor exige o endereço público do Brisa.");
    const contatos = await contatosConvite(tx, pessoaId);
    const destino = canal === "EMAIL" ? contatos.email : contatos.whatsapp;
    if (!destino || hash(destino) !== destinoHash) throw new ErroConvite("Confira o contato atual e atualize a página.");
    const permissao = await verificarContato(canal, destino, contatos.pessoaChave, tx);
    if (permissao === "BLOQUEADO") throw new ErroConvite("Contato revogado ou vinculado a outro cadastro.");
    if (canal === "WHATSAPP" && permissao !== "AUTORIZADO")
      throw new ErroConvite("Registre a autorização para esse WhatsApp na central.");
    const anterior = await tx.envioConviteCadastro.findUnique({
      where: { conviteId_canal: { conviteId, canal } }, select: { id: true },
    });
    if (anterior) throw new ErroConvite("Já houve uma tentativa por este canal. Confira o histórico do convite.");
    const tentativas = await tx.envioConviteCadastro.count({
      where: { destinoHash, criadoEm: { gte: new Date(Date.now() - 86_400_000) } },
    });
    if (tentativas >= 3) throw new ErroConvite("Limite de três tentativas para este contato nas últimas 24 horas.");
    const { id } = await tx.envioConviteCadastro.create({
      data: { conviteId, canal, usuarioId, destinoHash, estado: "ENVIANDO" }, select: { id: true },
    });
    return { canal, destino, pessoaChave: contatos.pessoaChave, link, chave: id };
  });
}

/** Reserva única por convite/canal. Falhas após iniciar o envio nunca liberam nova tentativa. */
export async function despacharConvite(db: PrismaClient, entrada: Entrada): Promise<string> {
  const reserva = await reservar(db, entrada).catch(erro => {
    if (erro instanceof ErroConvite) throw erro;
    throw new ErroConvite("Não foi possível reservar o envio. Confira o histórico do convite.");
  });
  const conferir = "Confira o envio no provedor antes de qualquer nova tentativa.";
  let resultado: Awaited<ReturnType<typeof enviarConvite>>;
  try { resultado = await enviarConvite(reserva); }
  catch { resultado = { estado: "INCERTO", motivo: conferir }; }
  const salvo = await db.envioConviteCadastro.updateMany({
    where: { id: reserva.chave, estado: "ENVIANDO" },
    data: { estado: resultado.estado, provedorId: resultado.provedorId },
  }).catch(() => null);
  if (!salvo?.count) throw new ErroConvite(conferir);
  if (resultado.estado !== "ACEITO") throw new ErroConvite(resultado.motivo);
  return resultado.motivo;
}
