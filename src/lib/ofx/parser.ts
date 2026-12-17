import { dataValida } from "../dominio/periodo";

export const LIMITE_OFX = 800 * 1024;
const LIMITE_LINHAS = 2000;

export class ErroOfx extends Error {
  name = "ErroOfx";
}

type LinhaOfx = { fitid: string; data: string; valor: number; descricao: string };
type Campos = Map<string, string>;

function invalido(): never {
  throw new ErroOfx("Extrato OFX incompleto ou inválido. Exporte novamente pelo banco.");
}

function decodificar(bytes: Uint8Array) {
  if (bytes.byteLength === 0) throw new ErroOfx("O arquivo OFX está vazio.");
  if (bytes.byteLength > LIMITE_OFX) throw new ErroOfx("O OFX ultrapassa 800 KB. Exporte um período menor.");
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    texto = new TextDecoder("windows-1252").decode(bytes);
    if (/(?:encoding|charset)\s*[:=]\s*["']?(?:utf-?8|65001)/i.test(texto.slice(0, 1024))) invalido();
  }
  if (texto.includes("<!") || /[\p{Cc}\u202a-\u202e\u2066-\u2069\ufffd]/u.test(texto.replace(/[\t\r\n]/g, ""))) invalido();
  return texto.trim();
}

// Só as referências de caractere do XML. Não se resolvem DTDs, entidades
// externas ou referências recursivas. No SGML o banco também envia "&" cru.
function decodificarCampo(texto: string, xml: boolean) {
  return texto.replace(/&(#x[\da-fA-F]+|#\d+|[A-Za-z]\w*);|&/g, (trecho, codigo: string) => {
    if (trecho === "&" && !xml) return trecho;
    switch (codigo) {
      case "amp": return "&";
      case "lt": return "<";
      case "gt": return ">";
      case "apos": return "'";
      case "quot": return '"';
    }
    if (!codigo?.startsWith("#")) invalido();
    const n = codigo.startsWith("#x") ? Number.parseInt(codigo.slice(2), 16) : Number(codigo.slice(1));
    if (n > 0x10ffff || /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(String.fromCodePoint(n))) invalido();
    return String.fromCodePoint(n);
  }).trim();
}

function lerLinha(campos: Campos, indice: number): LinhaOfx {
  const falha = (mensagem: string): never => { throw new ErroOfx("Movimento " + indice + " — " + mensagem); };
  const fitid = campos.get("FITID")?.normalize("NFC");
  if (!fitid || fitid.length > 255 || /[\p{Cc}\p{Cf}]/u.test(fitid)) return falha("identificador bancário (FITID) ausente ou inválido.");
  // O OFX registra a data civil do banco. Converter o instante para UTC pode mudar o dia.
  const dia = /^(\d{4})(\d\d)(\d\d)(?:(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?:\.\d{1,6})?)?(?:\[[+-]?\d{1,2}(?:\.\d+)?(?::[\w+-]{1,12})?\])?$/.exec(campos.get("DTPOSTED") ?? "");
  if (!dia) return falha("data de lançamento inválida.");
  const data = [dia[1], dia[2], dia[3]].join("-");
  if (!dataValida(data) || dia[1] === "0000") return falha("data de lançamento inválida.");
  // Montar os centavos por dígitos evita arredondamento e conversões de milhar.
  const quantia = /^([+-]?)(\d+)(?:[.,](\d{1,2}|\d{2}00))?$/.exec(campos.get("TRNAMT") ?? "");
  if (!quantia) return falha("valor inválido. Confira os centavos no arquivo.");
  const valor = Number(quantia[1] + quantia[2] + (quantia[3] ?? "").slice(0, 2).padEnd(2, "0"));
  if (!valor || Math.abs(valor) > 2147483647) return falha("valor zerado ou fora da faixa aceita.");
  const tipo = campos.get("TRNTYPE")?.toUpperCase();
  if ((tipo === "DEBIT" && valor > 0) || (tipo === "CREDIT" && valor < 0)) return falha("o sinal do valor diverge do tipo de lançamento.");
  const partes = [campos.get("NAME"), campos.get("MEMO")].filter(Boolean);
  const descricao = [...new Set(partes)].join(" · ").replace(/\s+/g, " ") || tipo || "Movimento bancário";
  return { fitid, data, valor, descricao };
}

const grupos = new Set(["OFX", "SIGNONMSGSRSV1", "SONRS", "STATUS", "FI", "BANKMSGSRSV1", "STMTTRNRS",
  "STMTRS", "BANKACCTFROM", "BANKTRANLIST", "STMTTRN", "LEDGERBAL", "AVAILBAL", "BANKACCTTO", "PAYEE"]);
const camposLinha = new Set(["DTPOSTED", "TRNAMT", "FITID", "TRNTYPE", "NAME", "MEMO"]);
const camposConta = new Set(["BANKID", "BRANCHID", "ACCTID"]);

function guardar(campos: Campos, nome: string, valor: string) {
  if (campos.has(nome) || valor.length > 1024) invalido();
  campos.set(nome, valor);
}

/** Lê apenas o extrato de uma conta. SGML 1.x permite omitir o fechamento
 * dos campos simples, mas exige o fechamento dos grupos de transações. */
export function lerOfx(bytes: Uint8Array) {
  const texto = decodificar(bytes);
  const inicio = texto.indexOf("<");
  if (inicio < 0 || inicio > 2048) invalido();
  const cabecalho = texto.slice(0, inicio).trim();
  if (cabecalho && !/^OFXHEADER:\s*1\d\d\b/i.test(cabecalho)) invalido();
  const xml = texto.startsWith("<?", inicio);
  const corpo = texto.slice(inicio).replace(/^(?:<\?(?:xml|OFX)\b[^<>]*\?>\s*){1,2}/i, "");
  const tag = /<(\/?)([a-z][\w.-]*)(\s+[^<>]*?)?(\/?)>/iy;
  const pilha: string[] = [];
  const unicos = new Set<string>();
  const conta = new Map<string, string>();
  const linhas = new Map<string, LinhaOfx>();
  let campos = new Map<string, string>();
  let numero = 0;
  let pos = 0;
  while (pos < corpo.length) {
    tag.lastIndex = pos;
    const encontrado = tag.exec(corpo);
    if (!encontrado || pilha.length > 24) invalido();
    const [, fecha, nomeBruto, atributos, vazio] = encontrado;
    const nome = nomeBruto.toUpperCase();
    if (atributos?.trim() && (nome !== "OFX" || fecha)) invalido();
    const proxima = corpo.indexOf("<", tag.lastIndex);
    const fim = proxima < 0 ? corpo.length : proxima;
    const valor = corpo.slice(tag.lastIndex, fim).trim();
    pos = fim;
    if (fecha) {
      if (pilha.pop() !== nome || vazio || valor) invalido();
      if (nome === "STMTTRN") {
        const linha = lerLinha(campos, numero);
        const anterior = linhas.get(linha.fitid);
        if (anterior && (anterior.data !== linha.data || anterior.valor !== linha.valor || anterior.descricao !== linha.descricao)) {
          throw new ErroOfx("O banco repetiu um identificador (FITID) com dados diferentes. Confira o extrato.");
        }
        linhas.set(linha.fitid, linha);
      }
      continue;
    }
    const pai = pilha.at(-1);
    if (!pai && nome !== "OFX") invalido();
    if (pai && (camposLinha.has(pai) || camposConta.has(pai) || pai === "CURDEF")) invalido();
    if (["OFX", "STMTRS", "BANKACCTFROM", "BANKTRANLIST", "CURDEF"].includes(nome)) {
      if (unicos.has(nome)) throw new ErroOfx("Escolha um arquivo OFX de uma única conta e um único extrato.");
      unicos.add(nome);
    }
    if (["CCSTMTRS", "INVSTMTRS", "CORRECTFITID", "CORRECTACTION", "CURRENCY", "ORIGCURRENCY"].includes(nome)) {
      throw new ErroOfx("Use um extrato de conta bancária em reais sem instruções de substituição ou estorno de registros.");
    }
    if (["CURDEF", "BANKACCTFROM", "BANKTRANLIST"].includes(nome) && pai !== "STMTRS" && pai !== "OFX") invalido();
    if (nome === "CURDEF" && valor.toUpperCase() !== "BRL") throw new ErroOfx("O extrato deve ser em reais (BRL).");
    if (nome === "STMTTRN") {
      if (pai !== "BANKTRANLIST") invalido();
      if (++numero > LIMITE_LINHAS) throw new ErroOfx("Exporte um período menor, com até 2.000 movimentos.");
      campos = new Map();
    }
    if (pai === "BANKACCTFROM" && camposConta.has(nome)) guardar(conta, nome, valor);
    if (pai === "STMTTRN" && camposLinha.has(nome)) guardar(campos, nome, decodificarCampo(valor, xml));
    if ((grupos.has(nome) && (vazio || valor)) || (vazio && valor)) invalido();
    const fechamentoExplicito = corpo.slice(pos, pos + nome.length + 3).toUpperCase() === "</" + nome + ">";
    if (!vazio && (xml || grupos.has(nome) || fechamentoExplicito)) pilha.push(nome);
  }
  if (pilha.length || !unicos.has("CURDEF") || !unicos.has("BANKTRANLIST")) invalido();
  const banco = conta.get("BANKID");
  const agencia = conta.get("BRANCHID") || null;
  const numeroConta = conta.get("ACCTID");
  const valido = /^\d(?:[\d ./-]{0,38}[\dxX])?$/;
  if (!banco || !/^\d{1,12}$/.test(banco) || !numeroConta || !valido.test(numeroConta) || (agencia && !valido.test(agencia))) {
    throw new ErroOfx("Confira o banco, a agência e a conta informados no OFX.");
  }
  if (!linhas.size) throw new ErroOfx("Não há movimentos no período deste extrato.");
  return { banco, agencia, conta: numeroConta, linhas: [...linhas.values()] };
}
