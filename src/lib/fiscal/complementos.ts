import "server-only";
import type { ComplementoFiscal, Prisma } from "@prisma/client";
import { documentoFiscal, ErroFiscal, hashFiscal, textoFiscal } from "./dominio";
import { normalizarEmail } from "../comunicacoes/dominio";
import { filtroGovernanca } from "../governanca/filtros";
import { listarContratosParaRecebimento } from "../consultas/contratos-para-recebimento";
import { normalizar } from "../dominio/normalizacao";

type Banco = Prisma.TransactionClient;
const endereco = { cep: true, endereco: true, numeroEndereco: true, complementoEndereco: true,
  bairro: true, cidade: true, uf: true } as const;
type Base = Prisma.PessoaGetPayload<{ select: typeof endereco }> & {
  id: string; legadoId: string; nome: string | null; cpfCnpj?: string | null; email?: string | null;
};
type Campo = { nome: string; titulo: string; max: number; valor: string; obrigatorio: boolean };
export type ItemComplemento = { chave: string; nome: string; tipo: "PESSOA" | "IMOVEL"; papel: string; versao: string; campos: Campo[] };
const cadastro: [keyof Base, string, number][] = [
  ["cep","CEP",10], ["endereco","Logradouro",255], ["numeroEndereco","Número",60],
  ["bairro","Bairro",60], ["cidade","Cidade",100], ["uf","UF",2],
];
const contato: [keyof Base, string, number][] = [["email","E-mail para a nota",254], ["cpfCnpj","CPF ou CNPJ",24]];

export function emailPrincipal(emails: { email: string; principal: boolean }[]) {
  const opcoes = emails.length === 1 ? emails : emails.filter(e => e.principal);
  return opcoes.length === 1 ? opcoes[0].email : null;
}

function baseFiscal(p: Base) {
  const pessoa = "cpfCnpj" in p;
  const tipo = pessoa ? "PESSOA" as const : "IMOVEL" as const;
  const chave = tipo + ":" + p.id;
  const identidade = hashFiscal([chave, p.legadoId, p.nome, p.cpfCnpj]);
  const campos = [...(pessoa ? contato : []), ...cadastro].filter(([nome]) => !p[nome]?.trim());
  if (!p.complementoEndereco && campos.some(([nome]) => cadastro.some(([end]) => end === nome)))
    campos.push(["complementoEndereco", "Complemento (opcional)", 156]);
  return { chave, tipo, identidade, campos };
}

function complemento(p: Base, salvo?: ComplementoFiscal | null) {
  const base = baseFiscal(p);
  const dados = salvo?.identidade === base.identidade ? JSON.parse(salvo.dados) as Record<string, string> : {};
  const campos = base.campos.map(([nome, titulo, max]) => ({
    nome, titulo, max, obrigatorio: nome !== "complementoEndereco", valor: dados[nome] ?? "",
  }));
  return { ...base, campos };
}

// Nunca substituir um campo que a origem passou a informar, nem transportar
// uma complementação para outro cadastro após uma troca de identidade.
export async function completarLacunas<T extends Base>(tx: Banco, p: T): Promise<T> {
  const { chave, campos } = baseFiscal(p);
  if (!campos.length) return p;
  const salvo = await tx.complementoFiscal.findUnique({ where: { chave } });
  if (!salvo) return p;
  const locais = complemento(p, salvo).campos.filter(c => c.valor);
  return { ...p, ...Object.fromEntries(locais.map(c => [c.nome, c.valor])) };
}

async function elegiveis(tx: Banco, contratos: {chave: string}[]) {
  const ids = contratos.flatMap(c => c.chave.startsWith("WIDESYS:") ? [c.chave.slice(8)] : []);
  if (!ids.length) return [];
  const vinculos = await tx.contratoLegado.findMany({
    where: { id: { in: ids }, origem: "WIDESYS" },
    select: { imovelLegadoId: true, partes: { where: { papel: { in: ["INQUILINO","PROPRIETARIO"] }, statusImportacao: "STAGING" },
      select: { pessoaLegadoId: true, papel: true, percentual: true } } },
  });
  const papeis = new Map<string, string>();
  for (const c of vinculos) for (const p of c.partes) {
    if (!p.pessoaLegadoId || p.papel === "PROPRIETARIO" && Number(p.percentual) !== 100) continue;
    papeis.set(p.pessoaLegadoId, p.papel === "INQUILINO" ? "Inquilino" : "Proprietário");
  }
  const [pessoas, imoveis, registros, aprovados] = await Promise.all([
    tx.pessoa.findMany({ where: { origem: "WIDESYS", ativo: true, legadoId: { in: [...papeis.keys()] }, ...await filtroGovernanca(tx,"PESSOA") },
      select: { id: true, legadoId: true, nome: true, ...endereco, cpfCnpj: true, emails: { select: { principal: true, email: true } } } }),
    tx.imovelLegado.findMany({ where: { origem: "WIDESYS", legadoId: { in: vinculos.flatMap(c => c.imovelLegadoId ? [c.imovelLegadoId] : []) },
      ...await filtroGovernanca(tx,"IMOVEL_LEGADO") }, select: { id: true, legadoId: true, nome: true, ...endereco } }),
    tx.complementoFiscal.findMany(),
    tx.cadastroFiscalCliente.findMany({ select: { pessoaId: true } }),
  ]);
  const salvos = new Map(registros.map(r => [r.chave, r]));
  const comPerfil = new Set(aprovados.map(a => a.pessoaId));
  const bases: Base[] = [...pessoas.filter(p => !comPerfil.has(p.id)).map(p => ({ ...p, email: emailPrincipal(p.emails) })), ...imoveis];
  return bases.flatMap(p => {
    const salvo = salvos.get(baseFiscal(p).chave);
    const { tipo, chave, identidade, campos } = complemento(p, salvo);
    if (!campos.length) return [];
    const item: ItemComplemento = {
      chave, tipo, nome: (p.nome || "Imóvel") + " · Widesys " + p.legadoId, campos,
      papel: tipo === "IMOVEL" ? "Imóvel" : papeis.get(p.legadoId)!,
      versao: hashFiscal([identidade, campos, salvo?.atualizadoEm.toISOString()]),
    };
    return [{ item, identidade }];
  });
}

export async function listarComplementos(tx: Banco, contratos: {chave: string}[]) {
  return (await elegiveis(tx, contratos)).map(i => i.item).sort((a,b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

export async function gravarComplemento(tx: Banco, form: FormData, usuarioId: string) {
  if (form.get("confirmar") !== "on") throw new ErroFiscal("Confirme os dados do cadastro selecionado.");
  const contratos = await listarContratosParaRecebimento(tx);
  const atual = (await elegiveis(tx, contratos.map(c => ({ chave: c.valor })))).find(r => r.item.chave === form.get("chave"));
  if (!atual || atual.item.versao !== form.get("versao")) throw new ErroFiscal("Os dados mudaram. Atualize a página e confira novamente.");
  const { chave, campos } = atual.item;
  const valores: Record<string,string> = {};
  for (const c of campos) {
    const valor = textoFiscal(form.get(c.nome), c.titulo, c.max, false);
    if (!valor) continue;
    if (c.nome === "email") {
      try { valores.email = normalizarEmail(valor); } catch { throw new ErroFiscal("Informe um e-mail válido para a nota."); }
    } else if (c.nome === "cpfCnpj") valores.cpfCnpj = documentoFiscal(valor);
    else if (c.nome === "cep") {
      if (!/^\d{2}\.?\d{3}-?\d{3}$/.test(valor)) throw new ErroFiscal("Confira o CEP de oito dígitos.");
      valores.cep = valor.replace(/\D/g,"");
    } else if (c.nome === "uf") {
      if (!/^[a-z]{2}$/i.test(valor)) throw new ErroFiscal("Informe a sigla da UF.");
      valores.uf = valor.toUpperCase();
    } else valores[c.nome] = valor;
  }
  if (atual.item.tipo === "IMOVEL" && (valores.cidade && normalizar(valores.cidade) !== "GOIANIA" || valores.uf && valores.uf !== "GO"))
    throw new ErroFiscal("A automação de locação própria exige imóvel em Goiânia.");
  const dados = { identidade: atual.identidade, dados: JSON.stringify(valores), atualizadoPor: usuarioId };
  await tx.complementoFiscal.upsert({ where: { chave }, create: { chave, ...dados }, update: dados });
}
