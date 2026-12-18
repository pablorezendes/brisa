import "server-only";
import { createHash, createHmac, randomUUID } from "node:crypto";
import type { ConviteAtualizacao, Prisma, PrismaClient } from "@prisma/client";
import { segredo } from "../acesso/token-sessao";
import { recursoEstaAtivo } from "../governanca/filtros";
import { completarLacunas, emailPrincipal } from "../fiscal/complementos";
import { conferirDocumento, identidade, lerDados, validarResposta } from "./dados";

type Banco = Prisma.TransactionClient;
const dia = 86400000;
export class ErroConvite extends Error {}
const expirado = "Link inválido, vencido ou já utilizado. Peça um novo link à Brisa.";
export const indisponivel = { ok: false as const, indisponivel: true, erro: expirado };
export const rotaInterna = "/cadastros/pessoas/atualizacao";
export const hash = (s:string) => createHash("sha256").update(s).digest("hex");
const tokenConvite = (id:string) => createHmac("sha256",segredo()).update("brisa:atualizacao-cadastral:v1:" + id).digest("base64url");
export function origemPublica() {
  const u = new URL(process.env.APP_PUBLIC_URL || "https://brisa.tescod.com");
  if (u.origin !== "https://brisa.tescod.com" && !["127.0.0.1","localhost"].includes(u.hostname))
    throw new ErroConvite("Confira o endereço público do Brisa.");
  return u.origin;
}
export function linkAtivo(c: ConviteAtualizacao, agora = new Date()) {
  if (c.estado !== "ABERTO" || c.abertoPara !== c.pessoaId || c.expiraEm <= agora) return null;
  const token = tokenConvite(c.id);
  if (hash(token) !== c.tokenHash) return null;
  return origemPublica() + "/atualizar-cadastro#" + token;
}

export const selecao = {
  id:true, nome:true, cpfCnpj:true, origem:true, legadoId:true, ativo:true,
  endereco:true, numeroEndereco:true, complementoEndereco:true, cep:true, bairro:true, cidade:true, uf:true,
  locatario:{select:{ id:true, cpfCnpj:true }},
  emails:{select:{email:true, principal:true},orderBy:{principal:"desc"}},
  telefones:{select:{telefone:true, principal:true},orderBy:{principal:"desc"}},
} as const;

export async function pessoaDisponivel(tx: Banco, pessoaId:string) {
  const p = await tx.pessoa.findUnique({ where:{id:pessoaId}, select:selecao });
  if (!p?.ativo || !await recursoEstaAtivo(tx,"PESSOA",p.id)) throw new ErroConvite("Cadastro indisponível.");
  return p;
}

export async function abrirConvite(tx: Banco, pessoaId: string, usuarioId: string, agora = new Date()) {
  const p = await pessoaDisponivel(tx,pessoaId);
  const atual = await tx.conviteAtualizacao.findUnique({ where:{ abertoPara:pessoaId } });
  if (atual) {
    if (atual.estado === "RESPONDIDO") throw new ErroConvite("Há uma resposta aguardando conferência.");
    if (atual.identidade === identidade(p) && linkAtivo(atual,agora) && await criadorAtivo(tx,atual)) return atual;
    const encerrado = await tx.conviteAtualizacao.updateMany({ where:{ id:atual.id,estado:"ABERTO" },
      data:{ abertoPara:null, estado:"ENCERRADO", decididoEm:agora, decididoPor:usuarioId } });
    if (!encerrado.count) throw new ErroConvite("Atualize a página antes de gerar outro link.");
  }
  const id = randomUUID();
  return tx.conviteAtualizacao.create({ data:{ id, pessoaId, abertoPara:pessoaId, tokenHash:hash(tokenConvite(id)),
    identidade:identidade(p), criadoPor:usuarioId, expiraEm:new Date(agora.getTime()+7*dia), respondidoEm:null, decididoEm:null } });
}

async function criadorAtivo(tx: Banco, c: ConviteAtualizacao) {
  const operador = await tx.usuario.findUnique({ where:{id:c.criadoPor},select:{ativo:true,perfil:true} });
  return operador?.ativo && operador.perfil === "ADMINISTRADOR";
}

export async function linkDisponivel(tx: Banco, c: ConviteAtualizacao) {
  const link = linkAtivo(c);
  if (!link || !await criadorAtivo(tx,c)) return null;
  try {
    const p = await pessoaDisponivel(tx,c.pessoaId);
    return c.identidade === identidade(p) ? link : null;
  } catch (e) { if (e instanceof ErroConvite) return null; throw e; }
}

async function buscarAtivo(tx: Banco, token: string) {
  if (!/^[\w-]{43}$/.test(token)) return null;
  const c = await tx.conviteAtualizacao.findUnique({ where:{tokenHash:hash(token)} });
  return c && await linkDisponivel(tx,c) ? c : null;
}

/** Única superfície anônima. Nunca retorna o cadastro, a pessoa ou dados de outros convites. */
export async function responder(db: PrismaClient, token: string, acao: string, dados: unknown) {
  if (acao === "verificar") return await buscarAtivo(db,token) ? {ok:true as const} : indisponivel;
  if (acao !== "enviar") return indisponivel;
  return db.$transaction(async tx => {
    const c = await buscarAtivo(tx,token);
    if (!c) return indisponivel;
    const resultado = validarResposta(dados);
    if (!resultado.ok) return { ...resultado, erro:"Confira os campos indicados." };
    const agora = new Date();
    const alterado = await tx.conviteAtualizacao.updateMany({
      where:{id:c.id, estado:"ABERTO", abertoPara:c.pessoaId, expiraEm:{gt:agora}, tokenHash:hash(token)},
      data:{ estado:"RESPONDIDO", dados:JSON.stringify(resultado.dados), respondidoEm:agora },
    });
    return alterado.count === 1 ? {ok:true as const} : indisponivel;
  });
}

export async function decidir(tx: Banco, pessoaId:string, id:string, versao:string, acao:string, usuarioId:string) {
  const c = await tx.conviteAtualizacao.findUnique({ where:{ id } });
  if (!c || c.pessoaId !== pessoaId || c.abertoPara !== pessoaId || c.atualizadoEm.toISOString() !== versao)
    throw new ErroConvite("O convite mudou. Atualize a página.");
  const estado = acao === "aprovar" ? "APROVADO" : acao === "recusar" ? "RECUSADO" : acao === "revogar" ? "REVOGADO" : null;
  if (!estado || (estado === "REVOGADO" ? c.estado !== "ABERTO" : c.estado !== "RESPONDIDO"))
    throw new ErroConvite("Ação indisponível para este convite.");
  if (estado === "APROVADO") {
    const p = await pessoaDisponivel(tx,pessoaId);
    if (identidade(p) !== c.identidade || !c.dados) throw new ErroConvite("O cadastro mudou. Recuse esta resposta e solicite uma nova atualização.");
    const dados = lerDados(c.dados);
    const anterior = await tx.cadastroFiscalCliente.findUnique({where:{pessoaId}});
    const base = await completarLacunas(tx, { ...p, email:emailPrincipal(p.emails) });
    if (!conferirDocumento(base,dados.cpfCnpj) || (p.locatario && !conferirDocumento(p.locatario,dados.cpfCnpj)) ||
      (anterior && anterior.documento !== dados.cpfCnpj))
      throw new ErroConvite("O CPF/CNPJ não corresponde ao cadastro. Confira a identidade antes de solicitar nova atualização.");
    const mesmoDocumento = await tx.cadastroFiscalCliente.findUnique({where:{documento:dados.cpfCnpj}});
    const outros = await tx.pessoa.findMany({ where:{id:{not:pessoaId}, ativo:true, cpfCnpj:{not:null}}, select:{cpfCnpj:true} });
    if ((mesmoDocumento && mesmoDocumento.pessoaId !== pessoaId) || outros.some(o => o.cpfCnpj?.replace(/\D/g,"") === dados.cpfCnpj))
      throw new ErroConvite("O CPF/CNPJ também consta em outro cadastro. Verifique a duplicidade antes de aprovar.");
    const aprovado = { identidade:c.identidade, conviteId:id, aprovadoPor:usuarioId, dados:JSON.stringify(dados), documento:dados.cpfCnpj };
    await tx.cadastroFiscalCliente.upsert({ where:{pessoaId}, create:{pessoaId,...aprovado},update:aprovado });
  }
  const atualizado = await tx.conviteAtualizacao.updateMany({ where:{ id, estado:c.estado, abertoPara:pessoaId, atualizadoEm:c.atualizadoEm },
    data:{ estado, decididoEm:new Date(), decididoPor:usuarioId, dados:null, abertoPara:null } });
  if (!atualizado.count) throw new ErroConvite("A resposta já foi processada.");
  return estado;
}
