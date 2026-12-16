import { parseBRL } from "./dinheiro";

type Conta = { legadoId: string; label: string | null; snapshot: string; status: string };
type Movimento = {
  contaBancariaLegadoId: string | null;
  dataMovimento: string | null;
  valor: number | null;
  statusImportacao: string;
};

/** Usa o sinal do movimento original uma única vez. Baixas e títulos não entram no caixa. */
export function calcularSaldosWidesys(
  contas: Conta[],
  movimentos: Movimento[],
  fonte: { quantidadeFonte: number; somaFonte: number },
  de: string | null,
  ate: string,
) {
  if (!contas.length || movimentos.length !== fonte.quantidadeFonte || (de && de > ate)) return null;
  const linhas = new Map<string, { id: string; nome: string; anterior: number; entradas: number; saidas: number; quantidade: number }>();
  for (const conta of contas) {
    const inicial = saldoInicialWidesys(conta.snapshot);
    if (conta.status !== "STAGING" || inicial === null || linhas.has(conta.legadoId)) return null;
    linhas.set(conta.legadoId, {
      id: conta.legadoId, nome: conta.label?.trim() || "Conta " + conta.legadoId,
      anterior: inicial, entradas: 0, saidas: 0, quantidade: 0,
    });
  }
  let total = 0;
  for (const m of movimentos) {
    const conta = linhas.get(m.contaBancariaLegadoId ?? "");
    if (!conta || !m.dataMovimento || m.valor === null || !Number.isSafeInteger(m.valor)
      || !["STAGING", "RECONCILIADO", "PROMOVIDO"].includes(m.statusImportacao)) return null;
    total += m.valor;
    if (m.dataMovimento > ate) continue;
    if (de && m.dataMovimento < de) conta.anterior += m.valor;
    else {
      conta.quantidade++;
      if (m.valor >= 0) conta.entradas += m.valor;
      else conta.saidas -= m.valor;
    }
  }
  if (total !== fonte.somaFonte) return null;
  const contasPorNome = Array.from(linhas.values()).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const consolidado = contasPorNome.reduce((s, c) => ({
    anterior: s.anterior + c.anterior, entradas: s.entradas + c.entradas,
    saidas: s.saidas + c.saidas, quantidade: s.quantidade + c.quantidade,
  }), { anterior: 0, entradas: 0, saidas: 0, quantidade: 0 });
  return { de, ate, contas: contasPorNome, consolidado };
}

/** Lê somente o controle de saldo. Ausência ou ambiguidade nunca vira saldo zero. */
export function saldoInicialWidesys(snapshot: string): number | null {
  try {
    const controles: unknown = JSON.parse(snapshot)?.raw?.controls;
    if (!Array.isArray(controles)) return null;
    const saldos = controles.filter(c => c?.id === "jform_saldo_inicial" && c?.name === "jform[saldo_inicial]");
    const valor = saldos.length === 1 ? saldos[0].value : null;
    if (typeof valor !== "string" || !/^-?(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{2})$/.test(valor.trim())) return null;
    const centavos = parseBRL(valor);
    return Number.isSafeInteger(centavos) ? centavos : null;
  } catch {
    return null;
  }
}
