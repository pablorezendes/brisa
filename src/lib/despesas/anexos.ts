import "server-only";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { carteiraIrrestrita, montarPolitica, perfilSomenteLeitura, pode, type PoliticaAcesso } from "../acesso/politica";
import { carregarCatalogoDespesas } from "./catalogo-servico";
import { contemComissaoRestrita } from "./sigilo";
import { despesaRestritaPorVinculo } from "./sigilo-vinculos";

export const LIMITE_ANEXO_DESPESA = 5 * 1024 * 1024;
const MAX_ANEXOS = 10;
type Banco = PrismaClient | Prisma.TransactionClient;
const metadados = { id: true, nomeOriginal: true, mimeType: true, tamanho: true } as const;

const pngInicio = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const pngFim = Buffer.from("0000000049454e44ae426082", "hex");
const extensoes = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png" } as const;
type TipoAnexo = keyof typeof extensoes;

// Verifica os delimitadores sem renderizar a imagem nem executar o PDF.
function tipoArquivo(bytes: Uint8Array): TipoAnexo | null {
  const inicio = Buffer.from(bytes.subarray(0, 16));
  if (/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(inicio.toString("latin1"))) {
    return /%%EOF[\r\n\t ]*$/.test(Buffer.from(bytes.subarray(-1024)).toString("latin1")) ? "application/pdf" : null;
  }
  if (inicio.equals(pngInicio) && bytes.length > 45 && Buffer.from(bytes.subarray(-12)).equals(pngFim)) return "image/png";
  if (bytes.length > 6 && inicio[0] === 255 && inicio[1] === 216 && inicio[2] === 255 &&
      bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217) return "image/jpeg";
  return null;
}

function nomeSeguro(nome: string, tipo: TipoAnexo) {
  const arquivo = nome.normalize("NFC").replaceAll("\\", "/").split("/").pop()!
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, "").replace(/[<>:"|?*]/g, "_").trim().replace(/[. ]+$/, "");
  if (!arquivo) throw new Error("Informe o nome do arquivo.");
  const extensao = tipo === "image/jpeg" && /\.jpeg$/i.test(arquivo) ? ".jpeg" : extensoes[tipo];
  const ponto = arquivo.lastIndexOf(".");
  const base = (ponto > 0 ? arquivo.slice(0, ponto) : arquivo).replace(/^[. ]+|[. ]+$/g, "") || "anexo";
  return Array.from(base).slice(0, 160 - extensao.length).join("") + extensao;
}

/** Arquivos ficam no SQLite privado/backup, nunca em public/ nem no repositório. */
export function validarArquivoDespesa(nome: string, mimeType: string, conteudo: Uint8Array) {
  if (!conteudo.byteLength || conteudo.byteLength > LIMITE_ANEXO_DESPESA) throw new Error("Envie um arquivo de até 5 MB.");
  const tipo = tipoArquivo(conteudo);
  if (!tipo || tipo !== mimeType) throw new Error("Formato inválido. Use PDF, JPEG ou PNG.");
  const nomeOriginal = nomeSeguro(nome, tipo);
  return { nomeOriginal, mimeType: tipo, tamanho: conteudo.byteLength, hash: createHash("sha256").update(conteudo).digest("hex") };
}

async function autorizar(db: Banco, usuarioId: string, escrita: boolean) {
  const usuario = await db.usuario.findUnique({ where: { id: usuarioId }, select: {
    id: true, perfil: true, ativo: true, acessoGlobal: true, permissoesExtras: true, permissoesNegadas: true,
    papelAcesso: { select: { ativo: true, permissoes: true } }, regrasAcesso: { select: { tipo: true, recursoId: true, efeito: true } },
  } });
  const politica = usuario && montarPolitica(usuario);
  if (!politica || !carteiraIrrestrita(politica) || perfilSomenteLeitura(politica) || !pode(politica, "despesas.ver") || (escrita && !pode(politica, "despesas.editar"))) throw new Error("Sem permissão para acessar documentos completos de despesas.");
  return politica;
}

async function exigirDocumento(db: Banco, despesaId: string, politica: PoliticaAcesso) {
  if (!despesaId || despesaId.length > 100) throw new Error("Despesa não encontrada.");
  const despesa = await db.despesaDocumento.findUnique({ where: { id: despesaId }, select: { origemChave: true, restrita: true,
    descricao: true, categoriaCodigo: true, categoriaRotulo: true, pagamentoObservacao: true,
    anexos: { select: { nomeOriginal: true } },
    rateios: { select: { categoria: true, descricao: true } } } });
  const chave = despesa?.origemChave;
  const origemId = chave && /^WIDESYS:PAGAR:([^\s:]+)$/.exec(chave)?.[1];
  if (!despesa || !chave || !origemId) throw new Error("Despesa não encontrada.");
  const excluido = await db.recursoGovernado.findFirst({ where: { tipo: "TITULO", origemId: chave, status: { not: "ATIVO" } }, select: { id: true } });
  if (excluido) throw new Error("Restaure a despesa na lixeira antes de acessar seus anexos.");
  const fonte = await db.tituloFinanceiroLegado.findUnique({ where: { id: origemId, origem: "WIDESYS", natureza: "PAGAR" }, select: {
    statusImportacao: true, planoContaRotulo: true, tipoCobrancaRotulo: true,
    _count: { select: { recebimentosLocais: { where: { restrito: true } } } },
  } });
  if (!fonte || !["STAGING", "RECONCILIADO", "PROMOVIDO"].includes(fonte.statusImportacao)) throw new Error("Despesa não encontrada.");
  // Um PDF integral pode revelar todas as parcelas. Não basta esconder a
  // comissão no agregado da carteira e deixar o documento aberto por outro ID.
  if (pode(politica, "comissoes.ver")) return;
  const textos = [
    despesa.descricao, despesa.categoriaRotulo, despesa.pagamentoObservacao,
    ...despesa.rateios.flatMap(r => [r.categoria, r.descricao]), ...despesa.anexos.map(a => a.nomeOriginal),
    fonte.planoContaRotulo, fonte.tipoCobrancaRotulo,
  ];
  if (despesa.restrita || fonte._count.recebimentosLocais > 0 || contemComissaoRestrita(textos)
    || (despesa.categoriaCodigo && (await carregarCatalogoDespesas(db)).some(c => c.codigo === despesa.categoriaCodigo && c.restrita))
    || await despesaRestritaPorVinculo(db, chave)) throw new Error("Este documento contém informação restrita ao administrador.");
}

export async function listarAnexosDespesa(db: PrismaClient, despesaId: string, usuarioId: string) {
  return db.$transaction(async tx => {
    const politica = await autorizar(tx, usuarioId, false);
    await exigirDocumento(tx, despesaId, politica);
    return tx.despesaAnexo.findMany({ where: { despesaId }, select: metadados, orderBy: { criadoEm: "asc" }, take: MAX_ANEXOS });
  });
}

export async function lerAnexoDespesa(db: PrismaClient, id: string, usuarioId: string) {
  if (!id || id.length > 100) throw new Error("Anexo não encontrado.");
  const { hash, ...anexo } = await db.$transaction(async tx => {
    const politica = await autorizar(tx, usuarioId, false);
    const meta = await tx.despesaAnexo.findUnique({ where: { id }, select: { despesaId: true, tamanho: true } });
    if (!meta || meta.tamanho <= 0 || meta.tamanho > LIMITE_ANEXO_DESPESA) throw new Error("Anexo não encontrado.");
    await exigirDocumento(tx, meta.despesaId, politica);
    return tx.despesaAnexo.findUniqueOrThrow({ where: { id, despesaId: meta.despesaId }, select: { ...metadados, conteudo: true, hash: true } });
  });
  // Os anexos anteriores já têm SHA-256. Preserve seus bytes sem impor retroativamente novos delimitadores.
  if (!Object.hasOwn(extensoes, anexo.mimeType) || anexo.tamanho !== anexo.conteudo.byteLength ||
      hash !== createHash("sha256").update(anexo.conteudo).digest("hex")) throw new Error("Anexo indisponível.");
  return { ...anexo, nomeOriginal: nomeSeguro(anexo.nomeOriginal, anexo.mimeType as TipoAnexo) };
}

export async function salvarAnexoDespesa(db: PrismaClient, despesaId: string, usuarioId: string, arquivo: { nome: string; mimeType: string; conteudo: Uint8Array }) {
  await autorizar(db, usuarioId, true);
  if (arquivo.conteudo.byteLength > LIMITE_ANEXO_DESPESA) throw new Error("Envie um arquivo de até 5 MB.");
  const conteudo = Buffer.from(arquivo.conteudo);
  const dados = validarArquivoDespesa(arquivo.nome, arquivo.mimeType, conteudo);
  return db.$transaction(async tx => {
    const politica = await autorizar(tx, usuarioId, true);
    await exigirDocumento(tx, despesaId, politica);
    if (!pode(politica, "comissoes.ver") && contemComissaoRestrita(dados.nomeOriginal)) throw new Error("Este documento contém informação restrita ao administrador.");
    const existente = await tx.despesaAnexo.findUnique({ where: { despesaId_hash: { despesaId, hash: dados.hash } }, select: metadados });
    if (existente) return existente;
    if (await tx.despesaAnexo.count({ where: { despesaId } }) >= MAX_ANEXOS) throw new Error("Esta despesa já possui 10 anexos.");
    return tx.despesaAnexo.create({ data: { ...dados, despesaId, criadoPorId: usuarioId, conteudo }, select: metadados });
  });
}
