import { describe, expect, it } from "vitest";
import { ErroOfx, lerOfx, LIMITE_OFX } from "./parser";

const movimento = (id = "0001", valor = "-1234.56", data = "20261217235959.000[-3:BRT]") =>
  "<STMTTRN><TRNTYPE>" + (valor.startsWith("-") ? "DEBIT" : "CREDIT") +
  "<DTPOSTED>" + data + "<TRNAMT>" + valor + "<FITID>" + id +
  "<CHECKNUM>9<NAME>PIX<MEMO>Água & luz</STMTTRN>";

const arquivo = (linhas = movimento()) => [
  "OFXHEADER:100", "DATA:OFXSGML", "VERSION:102", "SECURITY:NONE", "ENCODING:USASCII",
  "CHARSET:1252", "COMPRESSION:NONE", "OLDFILEUID:NONE", "NEWFILEUID:NONE", "",
  "<OFX><SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS></SONRS></SIGNONMSGSRSV1>",
  "<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL",
  "<BANKACCTFROM><BANKID>0756<BRANCHID>3299<ACCTID>001180-0<ACCTTYPE>CHECKING</BANKACCTFROM>",
  "<BANKTRANLIST><DTSTART>20261201<DTEND>20261231", linhas, "</BANKTRANLIST>",
  "<LEDGERBAL><BALAMT>1150.30<DTASOF>20261231</LEDGERBAL>",
  "</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>",
].join("\r\n");

const xml = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<?OFX OFXHEADER="200" VERSION="211" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>',
  '<OFX xmlns="http://ofx.net/types/2003/04"><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF>',
  "<BANKACCTFROM><BANKID>756</BANKID><ACCTID>11800</ACCTID></BANKACCTFROM>",
  "<BANKTRANLIST><STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260228</DTPOSTED>",
  "<TRNAMT>+10.10</TRNAMT><FITID>A&amp;B</FITID><CHECKNUM/>",
  "<MEMO>Servi&#xE7;o &amp; manuten&#231;ão</MEMO></STMTTRN></BANKTRANLIST>",
  "</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>",
].join("\n");

const ler = (texto: string) => lerOfx(new TextEncoder().encode(texto));

describe("OFX bancário", () => {
  it("interpreta SGML em Windows-1252 sem usar o horário UTC nem lançar o saldo", () => {
    const extrato = lerOfx(Buffer.from(arquivo(), "latin1"));
    expect(extrato).toEqual({
      banco: "0756", agencia: "3299", conta: "001180-0",
      linhas: [{ fitid: "0001", data: "2026-12-17", valor: -123456, descricao: "PIX · Água & luz" }],
    });
  });

  it("aceita OFX XML com BOM e referências de caractere", () => {
    expect(ler("\ufeff" + xml)).toEqual({
      banco: "756", agencia: null, conta: "11800",
      linhas: [{ fitid: "A&B", data: "2026-02-28", valor: 1010, descricao: "Serviço & manutenção" }],
    });
  });

  it("mantém os centavos de créditos e débitos, inclusive em arquivos com vírgula", () => {
    const linhas = ["0.01", "0,1", "-1", "12.3400", "-0.29"].map((v, i) => movimento(String(i), v, "20240229"));
    expect(ler(arquivo(linhas.join(""))).linhas.map(l => l.valor)).toEqual([1, 10, -100, 1234, -29]);
  });

  it("usa o FITID para separar movimentos do mesmo valor, data e descrição", () => {
    const linhas = ler(arquivo(movimento("001") + movimento("1") + movimento("001"))).linhas;
    expect(linhas.map(l => l.fitid)).toEqual(["001", "1"]);
  });

  it("rejeita o extrato inteiro se um FITID tiver duas versões", () => {
    expect(() => ler(arquivo(movimento() + movimento("0001", "10.01")))).toThrow("FITID");
    expect(() => ler(arquivo(movimento() + movimento().replace("PIX", "TED")))).toThrow("FITID");
  });

  it.each(["20260229", "20241331", "20260312250000", "202603120727", "20261217ABC"])("recusa data inválida %s", data => {
    expect(() => ler(arquivo(movimento("abc", "0.01", data)))).toThrow(ErroOfx);
  });

  it.each(["0", "-0.00", "1,234.56", "1.234,56", "2.345", "1.000", "1e2", "NaN", "21474836.48", ""])("recusa valor inválido %s", valor => {
    expect(() => ler(arquivo(movimento("abc", valor)))).toThrow(ErroOfx);
  });

  it.each([
    ["sem raiz", "Arquivo OFX"],
    ["binário", arquivo().replace("PIX", "\0")],
    ["sem movimentos", arquivo("")],
    ["sem FITID na última linha", arquivo(movimento() + movimento(""))],
    ["sem conta", arquivo().replace("<ACCTID>001180-0", "")],
    ["sem banco", arquivo().replace("<BANKID>0756", "")],
    ["sem moeda", arquivo().replace("<CURDEF>BRL", "")],
    ["moeda estrangeira", arquivo().replace("BRL", "USD")],
    ["débito com sinal invertido", arquivo().replace("-1234.56", "1234.56")],
    ["duas contas", arquivo().replace("</BANKACCTFROM>", "</BANKACCTFROM><BANKACCTFROM></BANKACCTFROM>")],
    ["dois extratos", arquivo() + arquivo()],
    ["OFX truncado", arquivo().slice(0, -6)],
    ["campo duplicado", arquivo().replace("<FITID>", "<FITID>B<FITID>")],
    ["movimento incompleto", arquivo().replace("</STMTTRN>", "")],
    ["correção de identificação", arquivo().replace("<NAME>", "<CORRECTFITID>antigo<NAME>")],
    ["XML sem fechamento de campo", xml.replace("</FITID>", "")],
    ["XML com identificador aninhado", xml.replace("<FITID>", "<FITID><FITID>2</FITID>")],
    ["identificador com caractere invisível", xml.replace("A&amp;B", "A&#x200B;B")],
    ["DTD", xml.replace("<BANKMSGSRSV1>", "<!DOCTYPE OFX><BANKMSGSRSV1>")],
    ["entidade desconhecida", xml.replace("&amp;", "&externo;")],
    ["referência de caractere inválida", xml.replace("&amp;", "&#xFFFFFF;")],
  ])("não importa parcialmente em caso de %s", (_, conteudo) => {
    expect(() => ler(conteudo)).toThrow(ErroOfx);
  });

  it("limita o tamanho e a quantidade de movimentos antes de gravar", () => {
    expect(() => lerOfx(new Uint8Array(LIMITE_OFX + 1))).toThrow("800 KB");
    expect(() => ler(arquivo(movimento().repeat(2001)))).toThrow("2.000");
  });
});
