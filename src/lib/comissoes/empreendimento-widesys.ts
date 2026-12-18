import { normalizar } from "../dominio/normalizacao";

type Imovel = { nome: string | null; tipo: string | null; empreendimentoNome: string | null };
type Resultado = { id: string | null; motivo: string };

export function planoContrato(snapshot: string) {
  try {
    const rotulos = JSON.parse(snapshot)?.campos?.planoconta_catid_rotulo;
    const plano = Array.isArray(rotulos) ? rotulos[0] : rotulos;
    return typeof plano === "string" ? plano : null;
  } catch {
    return null;
  }
}

const entidades = new Map(Object.entries({
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ccedil: "ç",
  atilde: "ã", otilde: "õ", agrave: "à", acirc: "â", ecirc: "ê", ocirc: "ô", uuml: "ü", nbsp: " ",
}));

export function rotulo(valor: string | null | undefined) {
  const texto = (valor ?? "").replace(/&([a-z]+|#\d{1,7}|#x[\da-f]{1,6});/gi, (original, chave: string) => {
    if (!chave.startsWith("#")) return entidades.get(chave.toLowerCase()) ?? original;
    const codigo = Number(chave.slice(1).replace(/^x/i, "0x"));
    return codigo <= 0x10ffff ? String.fromCodePoint(codigo) : original;
  });
  return normalizar(texto).replace(/^(?:-\s*)+/, "").replace(/^\[\s*(.*?)\s*\]$/, "$1");
}

const chave = (texto: string) => texto.replace(/[\s.-]/g, "");
const sufixo = (texto: string) => chave(texto.replace(/^ALUGUEL(?:\s+|$)/, ""));
const equivalencias = new Map([
  ["EDIFICIOROBERTA", "EDROBERTA"],
  ["ARMANDODEGODOY", "ARMDEGODOY"],
  ["CASARUA09", "CASARUA9"],
  ["CONSORCIONEXTRONENERGIARENOVAVEL", "NEXTRON"],
]);
const equivalente = (nome: string) => equivalencias.get(nome) ?? nome;
const pendente = (motivo: string): Resultado => ({ id: null, motivo });

/** A categoria de aluguel identifica o grupo. Quando ela abrange imóveis
 * diferentes, exige-se a identificação da unidade confirmada no cadastro. */
export function identificarEmpreendimento(
  plano: string, imovel: Imovel | null, ativos: { id: string; nome: string }[], planoContrato: string | null,
): Resultado {
  const titulo = rotulo(plano);
  const origem = sufixo(titulo);
  if (!titulo.startsWith("ALUGUEL ") || !origem) return pendente("Plano de aluguel sem empreendimento identificado.");
  const nome = chave(rotulo(imovel?.nome));
  const tipo = chave(rotulo(imovel?.tipo));
  let alvo = equivalente(origem);
  if (origem === "PIOXII") {
    if (/^GALPAO0?[12]PIOXII$/.test(nome) && tipo === "GALPAO") alvo = "GALPOESPIOXII";
    else if (!/^PIOXIISALA0?[1-4]$/.test(nome) || tipo !== "SALACOMERCIALTERREA") {
      return pendente("Confirme a identificação e o tipo do imóvel de Pio XII.");
    }
  } else if (origem === "SALASASSIS") {
    if (!/^ASSISSALA0?[12]$/.test(nome)) return pendente("Confirme a sala do empreendimento.");
    alvo = "ASSISCHATEAUBRIANT";
  } else if (origem === "ESTACIONAMENTO") {
    if (nome !== "LOJAMINASGERAIS") return pendente("Confirme o imóvel do estacionamento.");
    alvo = "AVMINASGERAIS";
  }

  const contrato = sufixo(rotulo(planoContrato));
  if (contrato && contrato !== origem && equivalente(contrato) !== alvo) {
    return pendente("O plano do contrato difere do título.");
  }
  const cadastrado = chave(rotulo(imovel?.empreendimentoNome));
  if (cadastrado && equivalente(cadastrado) !== alvo) {
    return pendente("O empreendimento do imóvel difere do título.");
  }
  const candidatos = ativos.filter(e => equivalente(chave(rotulo(e.nome))) === alvo);
  if (candidatos.length !== 1) {
    return pendente(candidatos.length ? "Há mais de um empreendimento compatível." : "Empreendimento ativo não identificado.");
  }
  return { id: candidatos[0].id, motivo: "Empreendimento identificado pelo plano de aluguel." };
}
