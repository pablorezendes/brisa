import type { ModeloRelatorio } from "./tipos";

function modelo(
  grupo: "Caixa" | "Financeiro" | "Cobranças" | "Despesas",
  id: string, titulo: string, descricao: string, modo: ModeloRelatorio["modo"] = "periodo",
): ModeloRelatorio {
  const permissoes: ModeloRelatorio["permissoes"] = [grupo === "Caixa" ? "caixa.ver" : "financeiro.ver", "cadastros.sensiveis"];
  if (id === "custos-rateados") permissoes.push("despesas.ver");
  return { id, titulo, descricao, grupo, modo, permissoes };
}

export const catalogoGerenciais: ModeloRelatorio[] = [
  modelo("Caixa", "resultado-mensal", "Resultado financeiro mensal", "Compare entradas, saídas e saldos de caixa mês a mês."),
  modelo("Caixa", "caixa-diario", "Fechamento diário do caixa", "Confira a abertura, o movimento e o saldo de cada dia com lançamentos."),
  modelo("Caixa", "caixa-contas", "Movimentação por conta", "Veja quanto entrou e saiu de cada conta e o que ficou sem vínculo."),
  modelo("Caixa", "caixa-plano", "Caixa por plano de contas", "Identifique onde o dinheiro entrou e onde foi aplicado, por classificação."),
  modelo("Caixa", "caixa-formas", "Meios de pagamento", "Compare valores e volumes movimentados por Pix, boleto e outros meios."),

  modelo("Financeiro", "titulos-competencia", "Contas por competência", "Compare cobranças, despesas, baixas acumuladas e saldos por mês completo.", "mensal"),
  modelo("Financeiro", "agenda-vencimentos", "Agenda de vencimentos", "Organize o que ainda precisa receber ou pagar, por dia de vencimento."),
  modelo("Financeiro", "previsao-caixa", "Previsão de caixa", "Projete o efeito diário dos títulos em aberto se forem liquidados no vencimento."),
  modelo("Financeiro", "titulos-quitados", "Títulos quitados", "Consulte contas liquidadas pela data da última baixa, com os valores acumulados por título."),
  modelo("Financeiro", "titulos-parciais", "Baixas parciais", "Encontre contas com parte paga ou recebida e o saldo que falta liquidar, por vencimento."),
  modelo("Financeiro", "sem-vencimento", "Contas sem vencimento", "Localize saldos em aberto que ficam fora da agenda por falta de data.", "atual"),

  modelo("Cobranças", "inadimplencia", "Inadimplência", "Priorize cobranças vencidas pelo tempo de atraso e pelo saldo em aberto.", "atual"),
  modelo("Cobranças", "atraso-faixas", "Atrasos por faixa de dias", "Veja quanto está em atraso há uma semana, um mês ou mais de 90 dias.", "atual"),
  modelo("Cobranças", "receber-clientes", "Contas por cliente", "Veja valores cobrados, recebidos e vencidos por cliente nos meses escolhidos.", "mensal"),
  modelo("Cobranças", "receitas-categorias", "Receitas por categoria", "Compare cobranças e valores recebidos por classificação nos meses escolhidos.", "mensal"),

  modelo("Despesas", "pagamentos-vencidos", "Pagamentos vencidos", "Confira fornecedores, dias de atraso e saldo que falta pagar.", "atual"),
  modelo("Despesas", "pagar-fornecedores", "Contas por fornecedor", "Compare despesas, pagamentos e valores vencidos por fornecedor nos meses escolhidos.", "mensal"),
  modelo("Despesas", "despesas-categorias", "Despesas por categoria", "Confira os gastos por classificação do Brisa ou plano de contas de origem.", "mensal"),
  modelo("Despesas", "custos-rateados", "Custos por empreendimento", "Veja as parcelas de despesas atribuídas a cada empreendimento por competência.", "mensal"),
];
