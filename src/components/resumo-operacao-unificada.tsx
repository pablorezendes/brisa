"use client";

import { Dinheiro, Kpi } from "@/components/ui";

/** Projeção numérica explícita; não recebe registros, DAL nem o resumo completo da consulta. */
type ResumoOperacaoUnificadaProps = {
  financeiro: boolean;
  aReceber?: boolean;
  movimento: boolean;
  fonteFinanceiraUnica: boolean;
  devido: number;
  pago: number;
  aberto: number;
  entradas: number;
  saidas: number;
  ativos: number;
  vinculados: number;
  pendentes: number;
  quarentena: number;
};

export function ResumoOperacaoUnificada({ financeiro, aReceber, movimento, fonteFinanceiraUnica, devido, pago, aberto, entradas, saidas, ativos, vinculados, pendentes, quarentena }: ResumoOperacaoUnificadaProps) {
  if (fonteFinanceiraUnica) return <div className={`mb-4 grid gap-3 ${quarentena ? "sm:grid-cols-2 xl:grid-cols-4" : "sm:grid-cols-3"}`}>
    <Kpi rotulo={financeiro ? "Total devido" : movimento ? "Entradas" : "Baixas disponíveis"} valor={financeiro || movimento ? <Dinheiro centavos={financeiro ? devido : entradas} /> : ativos} ajuda="Considera os lançamentos válidos nos filtros atuais." />
    {financeiro || movimento ? <>
      <Kpi rotulo={financeiro ? aReceber ? "Recebido" : "Pago" : "Saídas"} valor={<Dinheiro centavos={financeiro ? pago : saidas} />} ajuda={financeiro ? "Soma das baixas dos títulos selecionados, inclusive as parciais. A data do pagamento pode ser diferente do vencimento." : "Valores registrados nos lançamentos válidos desta seleção."} />
      <Kpi rotulo={financeiro ? "Saldo em aberto" : "Variação do caixa"} valor={<Dinheiro centavos={financeiro ? aberto : entradas - saidas} />} ajuda={financeiro ? "Saldo em aberto dos títulos válidos desta seleção." : "Entradas menos saídas dos movimentos válidos desta seleção."} />
    </> : null}
    {quarentena > 0 && <Kpi rotulo="Inconsistências na captura" valor={quarentena} nivel={quarentena ? "atencao" : "otimo"} ajuda="Registros com inconsistências ficam fora dos totais até a correção na origem." />}
  </div>;
  return <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    <Kpi rotulo="Registros disponíveis" valor={ativos} />
    <Kpi rotulo="Fontes vinculadas" valor={vinculados} ajuda="Fontes que representam o mesmo cadastro são contadas uma vez." />
    <Kpi rotulo="Sem vínculo confirmado" valor={pendentes} />
    <Kpi rotulo="Inconsistências na origem" valor={quarentena} nivel={quarentena ? "atencao" : "neutro"} />
  </div>;
}
