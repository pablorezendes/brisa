import { documentoFiscal, hashFiscal } from "../fiscal/dominio";
import { normalizarEmail, normalizarTelefoneBR } from "../comunicacoes/dominio";
import { codigoMunicipio } from "./municipios";

export type DadosCliente = {
  nome: string; cpfCnpj: string; email: string; telefone: string; cep: string;
  endereco: string; numeroEndereco: string; complementoEndereco: string; bairro: string;
  cidade: string; uf: string; municipio: string;
};
export type Identidade = { id: string; origem: string; legadoId: string; nome: string; cpfCnpj: string | null };
export function identidade(p: Identidade) {
  return hashFiscal([p.id, p.origem, p.legadoId, p.nome, p.cpfCnpj?.replace(/\D/g, "")]);
}

export function validarResposta(valor: unknown) {
  const v = (valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {}) as Record<string, unknown>;
  const campos: Record<string,string> = {};
  function texto(k: string, max: number, opcional = false) {
    const bruto = v[k];
    const s = typeof bruto === "string" ? bruto.trim() : "";
    if (!s && !opcional) campos[k] = "Preencha este campo.";
    if (s.length > max || /[\x00-\x1f\x7f<>]/u.test(s) || (bruto != null && typeof bruto !== "string"))
      campos[k] = "Confira o conteúdo. Use até " + max + " caracteres.";
    return s.replace(/\s+/gu," ");
  }
  const nome = texto("nome",150);
  if (nome.length < 2 || !/\p{L}/u.test(nome)) campos.nome = "Informe o nome completo ou a razão social.";
  let cpfCnpj = "", email = "", telefone = "";
  try { cpfCnpj = documentoFiscal(texto("cpfCnpj",24)); } catch { campos.cpfCnpj = "Confira os dígitos do CPF ou CNPJ."; }
  try { email = normalizarEmail(texto("email",254)); } catch { campos.email = "Informe um e-mail válido."; }
  const celular = texto("telefone",32,true);
  if (celular) {
    try { telefone = normalizarTelefoneBR(celular); } catch { campos.telefone = "Informe um telefone com DDD."; }
  }
  const cep = texto("cep",10).replace(/[.\s-]/g,"");
  if (!/^\d{8}$/.test(cep) || cep === "00000000") campos.cep = "Informe os 8 dígitos do CEP.";
  const uf = texto("uf",2).toUpperCase(), cidade = texto("cidade",100);
  const municipio = codigoMunicipio(cidade, uf);
  if (!municipio) campos.cidade = "Confira o nome da cidade e a UF conforme o cadastro do IBGE.";
  const dados: DadosCliente = { nome, cpfCnpj, email, telefone, cep, cidade, uf, municipio: municipio ?? "",
    endereco: texto("endereco",255), numeroEndereco: texto("numeroEndereco",60), bairro: texto("bairro",60),
    complementoEndereco: texto("complementoEndereco",156,true) };
  if (v.confirmar !== true) campos.confirmar = "Confirme os dados antes de enviar.";
  if (Object.keys(campos).length) return { ok: false as const, campos };
  return { ok: true as const, dados };
}

export function lerDados(json: string): DadosCliente {
  const dados = validarResposta({ ...JSON.parse(json), confirmar: true });
  if (!dados.ok) throw new Error("Cadastro fiscal inválido.");
  return dados.dados;
}

export function conferirDocumento(p: {cpfCnpj:string|null}, novo:string) {
  const numero = p.cpfCnpj?.replace(/\D/g, "");
  return !numero || numero === novo;
}
