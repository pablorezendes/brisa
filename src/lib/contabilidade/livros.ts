import { dataValida } from "../dominio/periodo";
import { mesValido } from "../relatorios/fluxo";
import type { Relatorio } from "../relatorios/tipos";
import { GRUPO_NOME as grupos, GRUPOS as ordem, type Conta, type Partida } from "./tipos";

export type Livro = "diario" | "razao" | "balancete" | "dre" | "balanco";
export type Tabela = Pick<Relatorio, "titulo" | "filtros" | "colunas" | "resumo" | "linhas">;
type Coluna = Tabela["colunas"][number];

const coluna = (titulo: string, largura: number, tipo: Coluna["tipo"] = "texto"): Coluna => ({ titulo, largura, tipo });
const moeda = (titulo: string) => coluna(titulo, 87, "dinheiro");
const linha = (...celulas: (string | number | null)[]) => ({ celulas, contabiliza: true });
const indicador = (rotulo: string, valor: number) => ({ rotulo, valor });
const lado = (saldo: number) => saldo > 0 ? "D" : saldo < 0 ? "C" : null;
const porCodigo = new Intl.Collator("pt-BR", { numeric: true });

function somar(a: number, b: number) {
  const soma = a + b;
  if (!Number.isSafeInteger(soma)) throw new Error("O saldo excede o limite de cálculo em centavos.");
  return soma;
}

// Convenção interna do razão: débito positivo, crédito negativo. A natureza do
// saldo só é convertida ao apresentar o balanço ou separar o indicador D/C.
type Movimento = { partida: Partida; debito: boolean };
type Ficha = {
  conta: Conta;
  anterior: number;
  debitos: number;
  creditos: number;
  movimentos: Movimento[];
};

function saldo(ficha: Ficha) {
  return somar(ficha.anterior, ficha.debitos - ficha.creditos);
}

function montarDiario(mes: Partida[], plano: Map<string, Ficha>): Tabela {
  const total = mes.reduce((s, p) => somar(s, p.valor), 0);
  return {
    titulo: "Livro Diário",
    filtros: "Cada linha representa uma partida com o mesmo valor a débito e a crédito.",
    resumo: [indicador("Débitos", total), indicador("Créditos", total)],
    colunas: [
      coluna("Data", 62, "data"), coluna("Origem", 56), coluna("Referência", 70), coluna("Histórico", 130),
      coluna("Centro de custo", 91), coluna("Débito", 58), coluna("Conta debitada", 94),
      coluna("Crédito", 58), coluna("Conta creditada", 94), moeda("Valor"),
    ],
    linhas: mes.map(p => linha(
      p.data, p.origem, p.referencia, p.historico, p.centro,
      p.debito, plano.get(p.debito)!.conta.nome, p.credito, plano.get(p.credito)!.conta.nome, p.valor,
    )),
  };
}

function montarRazao(fichas: Ficha[], selecionada?: Ficha): Tabela {
  const linhas: Tabela["linhas"] = [];
  let debitos = 0, creditos = 0;
  const rotulo = (f: Ficha) => f.conta.codigo + " · " + f.conta.nome;
  for (const f of selecionada ? [selecionada] : fichas) {
    let atual = f.anterior;
    debitos = somar(debitos, f.debitos);
    creditos = somar(creditos, f.creditos);
    linhas.push(linha(rotulo(f), null, null, "Saldo anterior", null, null, null, null, Math.abs(atual), lado(atual)));
    for (const { partida: p, debito } of f.movimentos) {
      atual = somar(atual, debito ? p.valor : -p.valor);
      linhas.push(linha(
        rotulo(f), p.data, p.referencia, p.historico, p.centro, debito ? p.credito : p.debito,
        debito ? p.valor : null, debito ? null : p.valor, Math.abs(atual), lado(atual),
      ));
    }
  }
  return {
    titulo: "Livro Razão",
    filtros: (selecionada ? rotulo(selecionada) : "Todas as contas") + " · D indica saldo devedor e C indica saldo credor.",
    resumo: [indicador("Débitos", debitos), indicador("Créditos", creditos)],
    colunas: [
      coluna("Conta", 119), coluna("Data", 65, "data"), coluna("Referência", 70), coluna("Histórico", 123),
      coluna("Centro de custo", 84), coluna("Contrapartida", 69), moeda("Débito"), moeda("Crédito"),
      coluna("Saldo", 90, "saldo"), coluna("D/C", 33),
    ],
    linhas,
  };
}

function montarBalancete(fichas: Ficha[]): Tabela {
  let debitos = 0, creditos = 0, devedor = 0, credor = 0;
  const linhas = fichas.map(f => {
    const final = saldo(f);
    debitos = somar(debitos, f.debitos);
    creditos = somar(creditos, f.creditos);
    if (final > 0) devedor = somar(devedor, final);
    if (final < 0) credor = somar(credor, -final);
    return linha(
      f.conta.codigo, f.conta.nome, grupos[f.conta.grupo], Math.abs(f.anterior), lado(f.anterior),
      f.debitos, f.creditos, Math.abs(final), lado(final),
    );
  });
  return {
    titulo: "Balancete de verificação",
    filtros: "D indica saldo devedor e C indica saldo credor. Débitos e créditos correspondem ao mês.",
    resumo: [
      indicador("Débitos", debitos), indicador("Créditos", creditos),
      indicador("Saldo devedor", devedor), indicador("Saldo credor", credor),
    ],
    colunas: [
      coluna("Código", 83), coluna("Conta", 156), coluna("Grupo", 104), coluna("Saldo anterior", 90, "saldo"),
      coluna("D/C inicial", 54), moeda("Débitos"), moeda("Créditos"), coluna("Saldo final", 90, "saldo"), coluna("D/C final", 54),
    ],
    linhas,
  };
}

function montarDre(fichas: Ficha[]): Tabela {
  const linhas: Tabela["linhas"] = [];
  let receitas = 0, despesas = 0;
  for (const f of fichas) {
    if (f.conta.grupo !== "RECEITA" && f.conta.grupo !== "DESPESA") continue;
    if (!f.debitos && !f.creditos) continue;
    const efeito = f.creditos - f.debitos;
    if (f.conta.grupo === "RECEITA") receitas = somar(receitas, efeito);
    else despesas = somar(despesas, -efeito);
    linhas.push(linha(grupos[f.conta.grupo], f.conta.codigo, f.conta.nome, efeito));
  }
  return {
    titulo: "Demonstração do resultado (DRE)",
    filtros: "Somente a competência escolhida. Valores negativos reduzem o resultado do mês.",
    resumo: [indicador("Receitas", receitas), indicador("Despesas", despesas), indicador("Resultado", somar(receitas, -despesas))],
    colunas: [coluna("Grupo", 123), coluna("Código", 111), coluna("Conta", 325), moeda("Efeito no resultado")],
    linhas,
  };
}

function montarBalanco(fichas: Ficha[]): Tabela {
  const linhas: Tabela["linhas"] = [];
  let ativo = 0, passivo = 0, pl = 0, resultado = 0;
  for (const f of fichas) {
    const s = saldo(f);
    const { grupo, codigo, nome } = f.conta;
    if (!s) continue;
    if (grupo === "RECEITA" || grupo === "DESPESA") {
      // A parcela que já foi transferida ao PL por partida de encerramento tem
      // contrapartida nas próprias contas de resultado. Só resta o saldo líquido.
      resultado = somar(resultado, -s);
      continue;
    }
    if (grupo === "ATIVO") ativo = somar(ativo, s);
    else if (grupo === "PASSIVO") passivo = somar(passivo, -s);
    else pl = somar(pl, -s);
    linhas.push(linha(grupos[grupo], codigo, nome, grupo === "ATIVO" ? s : null, grupo === "ATIVO" ? null : -s));
  }
  if (resultado) linhas.push(linha(grupos.PL, null, "Resultado acumulado a transferir", null, resultado));
  pl = somar(pl, resultado);
  return {
    titulo: "Balanço patrimonial",
    filtros: "Posição até o fim do mês. O patrimônio líquido (PL) inclui o resultado acumulado a transferir.",
    resumo: [
      indicador("Ativo", ativo), indicador("Passivo", passivo), indicador("Patrimônio líquido", pl),
      indicador("Diferença", somar(ativo, -somar(passivo, pl))),
    ],
    colunas: [coluna("Grupo", 118), coluna("Código", 109), coluna("Conta", 270), moeda("Ativo"), moeda("Passivo e PL")],
    linhas,
  };
}

/** Recebe o histórico de uma única empresa. Contas inativadas mantêm o seu histórico. */
export function livros(partidas: readonly Partida[], contas: readonly Conta[], mes: string, conta?: string): Record<Livro, Tabela> {
  if (!mesValido(mes)) throw new Error("Competência inválida.");
  const plano = new Map<string, Ficha>();
  for (const c of contas) {
    if (!c.codigo || plano.has(c.codigo) || !Object.hasOwn(grupos, c.grupo)) throw new Error("Plano de contas inválido.");
    plano.set(c.codigo, { conta: c, anterior: 0, debitos: 0, creditos: 0, movimentos: [] });
  }
  if (conta && !plano.has(conta)) throw new Error("Conta do razão não encontrada.");
  const chaves = new Set<string>();
  const atuais: Partida[] = [];
  for (const p of partidas) {
    if (!dataValida(p.data)) throw new Error("Data contábil inválida.");
    const competencia = p.data.slice(0, 7);
    if (competencia > mes) continue;
    if (!p.chave || chaves.has(p.chave)) throw new Error("Identificação ausente ou repetida no livro.");
    chaves.add(p.chave);
    const d = plano.get(p.debito), c = plano.get(p.credito);
    if (!d || !c || d === c || !Number.isSafeInteger(p.valor) || p.valor <= 0) throw new Error("Partida contábil inválida.");
    if (competencia < mes) {
      d.anterior = somar(d.anterior, p.valor);
      c.anterior = somar(c.anterior, -p.valor);
    } else {
      atuais.push(p);
    }
  }
  atuais.sort((a, b) => a.data.localeCompare(b.data) || Number(b.origem === "Abertura") - Number(a.origem === "Abertura") || porCodigo.compare(a.chave, b.chave));
  for (const p of atuais) {
    const d = plano.get(p.debito)!, c = plano.get(p.credito)!;
    d.debitos = somar(d.debitos, p.valor);
    c.creditos = somar(c.creditos, p.valor);
    d.movimentos.push({ partida: p, debito: true });
    c.movimentos.push({ partida: p, debito: false });
  }
  const fichas = [...plano.values()].filter(f => f.anterior || f.movimentos.length)
    .sort((a, b) => ordem.indexOf(a.conta.grupo) - ordem.indexOf(b.conta.grupo)
      || porCodigo.compare(a.conta.codigo, b.conta.codigo));
  return {
    diario: montarDiario(atuais, plano),
    razao: montarRazao(fichas, conta ? plano.get(conta) : undefined),
    balancete: montarBalancete(fichas),
    dre: montarDre(fichas),
    balanco: montarBalanco(fichas),
  };
}
