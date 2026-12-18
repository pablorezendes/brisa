import { normalizar } from "../dominio/normalizacao";

type Titulo = {
  snapshot: string;
  planoContaRotulo: string | null;
  valorDevido: number | null;
  juros: number | null;
  multa: number | null;
  desconto: number | null;
};

export type ComposicaoWidesys = {
  aluguel: number;
  iptu: number;
  cond: number;
  outros: number;
  acrescimos: number;
  abatimento: number;
  motivo: string | null;
  semAluguel: boolean;
};

const chave = (s: string) => normalizar(s).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const valido = (v: number | null): v is number =>
  v !== null && Number.isSafeInteger(v) && v >= 0 && v <= 2_147_483_647;

function lerCampos(snapshot: string): Record<string, unknown> | null {
  try {
    const registro = JSON.parse(snapshot);
    if (registro?.entidade !== undefined && registro.entidade !== "TITULO_RECEBER") return null;
    const campos = registro?.campos;
    return campos && typeof campos === "object" && !Array.isArray(campos) ? campos : null;
  } catch {
    return null;
  }
}

// O importador reúne os valores de uma mesma chave vindos da tabela e do
// detalhe. Uma repetição idêntica é uma só evidência, e divergências exigem
// conferência. As parcelas com chaves distintas são lidas separadamente.
function valorUnico(bruto: unknown, negativo = false): number | null {
  const valores = Array.isArray(bruto) ? bruto : [bruto];
  let resultado: number | null = null;
  for (const item of valores) {
    if (typeof item !== "string") return null;
    const s = item.trim().replace(/^R\$\s*/i, "");
    const partes = /^(-?)(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))$/.exec(s)
      ?? /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
    if (!partes || (partes[1] === "-") !== negativo) return null;
    const valor = Number(partes[2].replaceAll(".", "")) * 100 + Number((partes[3] ?? "").padEnd(2, "0"));
    if (!valido(valor) || (resultado !== null && resultado !== valor)) return null;
    resultado = valor;
  }
  return resultado;
}

function conferirCampo(campos: Record<string, unknown>, aliases: string[], salvo: number | null): number | null {
  if (salvo !== null && !valido(salvo)) return null;
  let total = salvo;
  for (const alias of aliases) {
    if (!Object.hasOwn(campos, alias)) continue;
    const valor = valorUnico(campos[alias]);
    if (valor === null || (total !== null && valor !== total)) return null;
    total = valor;
  }
  return total ?? 0;
}

const naoLocacao = /^(?:dl|rc|acordo|consorcio|(?:receb_)?(?:emprestimo|ressarcimento))(?:_|$)/;
const sinalLocacao = /(?:^|_)(?:aluguel|alugueis|locacao|condominio|iptu)(?:_|$)/;
const rotulosPlano = ["plano_conta_ordenar_tabela_por_plano_conta", "plano_conta_rotulo", "planoconta_rotulo"];
const parcela = /^(iptu_administrado|condominio_administrado|conta_de_agua_administrada|bonificacao_ate_o_vencimento)(?:_\d+_\d+)?$/;
export const REPASSE_MISTO = "Há IPTU e condomínio juntos na mesma parcela.";
export const SEM_ALUGUEL_EXPLICITO = "Aluguel não identificado no detalhe.";

export function tarifaIntegral(t: Titulo) {
  const c = lerCampos(t.snapshot);
  if (!c || !t.valorDevido || t.juros || t.multa || t.desconto) return false;
  const tarifa = "valor_administracao_de_tarifa_bancaria";
  const totais = new Set(["valor_recebido", "valor_devido_ordenar_tabela_por_valor_devido", "valor_pago_ordenar_tabela_por_valor_pago"]);
  if (Object.keys(c).some(k => k !== tarifa && !totais.has(k) && /^(valor_|iptu|condominio|conta_de_agua|tarifa|bonificacao)/.test(k))) return false;
  return valorUnico(c[tarifa]) === t.valorDevido && valorUnico(c.valor_recebido) === t.valorDevido
    && [...totais].every(k => !Object.hasOwn(c, k) || valorUnico(c[k]) === t.valorDevido)
    && ["mora", "juros", "multa", "desconto"].every(k => !Object.hasOwn(c, k) || valorUnico(c[k]) === 0);
}

/** Reconstrói a cobrança original em centavos. Uma baixa, o valor recebido e o
 * controle de multa/juros nunca são parcelas adicionais da composição. */
export function lerComposicao(t: Titulo): ComposicaoWidesys {
  const r: ComposicaoWidesys = { aluguel: 0, iptu: 0, cond: 0, outros: 0, acrescimos: 0, abatimento: 0, motivo: null, semAluguel: false };
  const duvida = (motivo: string) => ({ ...r, motivo });
  const campos = lerCampos(t.snapshot);
  if (!campos) return duvida("Detalhe do título indisponível.");
  const plano = chave(t.planoContaRotulo ?? "");
  for (const rotulo of rotulosPlano) {
    if (!Object.hasOwn(campos, rotulo)) continue;
    const valor = campos[rotulo];
    const opcoes = Array.isArray(valor) ? valor : [valor];
    if (!opcoes.length || opcoes.some(o => typeof o !== "string" || chave(o) !== plano)) {
      return duvida("Há divergência no plano de contas.");
    }
  }
  const nomes = Object.keys(campos);
  const alugueis = nomes.filter(k => /^valor_aluguel(?:_|$)/.test(k));
  const referenciaLocacao = (k: string) => {
    // Há colunas "contrato_..." também em receitas avulsas, sem vínculo.
    if (k === "contrato" || k === "contrato_id") return true;
    if (!/^referencia_lista_\d+_(?:entidade|papel_origem)$/.test(k)) return false;
    const valor = campos[k];
    const referencias = Array.isArray(valor) ? valor : [valor];
    return referencias.some(v => typeof v !== "string" || sinalLocacao.test(chave(v)) || chave(v) === "contrato");
  };
  if (naoLocacao.test(plano) && !sinalLocacao.test(plano)
    && !nomes.some(k => sinalLocacao.test(k) || referenciaLocacao(k))) {
    return { ...r, semAluguel: true };
  }
  if (alugueis.length !== 1) return duvida(alugueis.length ? "Mais de um valor de aluguel no título." : SEM_ALUGUEL_EXPLICITO);
  if (!/^aluguel_.+/.test(plano) || alugueis[0] !== "valor_" + plano) {
    return duvida("O plano de contas não confirma o aluguel.");
  }
  const aluguel = valorUnico(campos[alugueis[0]]);
  if (!aluguel) return duvida("Valor de aluguel inválido ou divergente.");
  r.aluguel = aluguel;

  const multa = conferirCampo(campos, ["multa", "valor_multa"], t.multa);
  const juros = conferirCampo(campos, ["mora", "juros", "valor_mora", "valor_juros"], t.juros);
  const desconto = conferirCampo(campos, ["desconto", "valor_desconto"], t.desconto);
  if (multa === null || juros === null || desconto === null) return duvida("Confira multa, juros e desconto.");
  r.acrescimos = multa + juros;
  for (const nome of nomes) {
    const tipo = parcela.exec(nome)?.[1];
    const misto = nome.startsWith("condominio_administrado_iptu_e_condominio_");
    const correcao = nome.startsWith("bonificacao_ate_o_vencimento_desconto_cobranca_errada_iptu_")
      || nome.startsWith("bonificacao_ate_o_vencimento_desconto_cobranca_errada_de_iptu_");
    if (!tipo && !misto && !correcao && nome !== "tarifa_bancaria") {
      if (/^(?:condominio|iptu|conta_de_agua|bonificacao|tarifa_bancaria)(?:_|$)/.test(nome)) {
        return duvida("Há um encargo sem identificação segura.");
      }
      continue;
    }
    const abate = tipo === "bonificacao_ate_o_vencimento" || correcao;
    const valor = valorUnico(campos[nome], abate);
    if (valor === null) return duvida("Há parcelas inválidas ou divergentes no título.");
    if (abate) r.abatimento += valor;
    else if (tipo === "iptu_administrado") r.iptu += valor;
    else if (tipo === "condominio_administrado") r.cond += valor;
    else r.outros += valor;
    if (misto && !r.motivo) r.motivo = REPASSE_MISTO;
    if (correcao) r.motivo = "Confira a bonificação referente ao IPTU.";
  }
  if (desconto && r.abatimento && desconto !== r.abatimento) return duvida("Confira o desconto e as bonificações.");
  r.abatimento ||= desconto;
  if (r.abatimento > aluguel) return duvida("O abatimento supera o aluguel.");
  const devido = r.aluguel + r.iptu + r.cond + r.outros + r.acrescimos - r.abatimento;
  if (!valido(t.valorDevido) || devido !== t.valorDevido) return duvida("A composição não fecha com o valor devido.");
  return r;
}
