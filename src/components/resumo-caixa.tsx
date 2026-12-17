import Link from "next/link";
import { acessoAtual } from "@/lib/acesso/servidor";
import { pode, podeAbrirRota } from "@/lib/acesso/politica";
import { saldoInicialDasContas } from "@/lib/consultas/caixa-periodo";
import { operacaoNaRequisicao } from "@/lib/consultas/operacao-na-requisicao";
import { filtrarOperacaoVisivel } from "@/lib/consultas/unificacao";
import type { Periodo } from "@/lib/dominio/periodo";
import { apurarCaixaPeriodo } from "@/lib/unificacao/caixa-periodo";
import { Dinheiro, Kpi, Sigilo } from "./ui";

export async function ResumoCaixa({ mes, periodo }: { mes: string; periodo: Periodo | null }) {
  const acesso = await acessoAtual();
  if (!podeAbrirRota(acesso, "/caixa") || !pode(acesso, "cadastros.sensiveis")
    || !["ADMINISTRADOR", "FINANCEIRO"].includes(acesso.perfil)) return null;
  const administrador = acesso.perfil === "ADMINISTRADOR";
  const [operacao, inicial] = await Promise.all([
    operacaoNaRequisicao(), administrador ? saldoInicialDasContas() : null,
  ]);
  const { linhas } = filtrarOperacaoVisivel(operacao, acesso.perfil);
  const caixa = apurarCaixaPeriodo(linhas, mes, periodo, inicial);
  const qs = periodo ? `de=${periodo.de}&ate=${periodo.ate}` : `mes=${mes}`;
  return (
    <section className="mb-6 mt-5" aria-label="Caixa por data de lançamento">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-tinta">Caixa por data de lançamento</h2>
        <div className="flex flex-wrap gap-4 text-sm font-semibold text-oliva-escura">
          <Link prefetch={false} href={`/caixa/fluxo?${qs}`} className="hover:underline">Fluxo por conta →</Link>
          <Link prefetch={false} href={`/caixa?${qs}`} className="hover:underline">Conferir extrato →</Link>
        </div>
      </div>
      <div className={`grid gap-3 ${administrador ? "sm:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3"}`}>
        {administrador && <Kpi rotulo="Saldo anterior" valor={<Dinheiro centavos={caixa.anterior} />}
          detalhe={inicial === null ? "Confira a captura das contas." : "Todas as contas antes do primeiro dia"} />}
        <Kpi rotulo="Entradas" valor={<Dinheiro centavos={caixa.entradas} />}
          detalhe={<Sigilo>{caixa.qtdEntradas} lançamentos</Sigilo>} />
        <Kpi rotulo="Saídas" valor={<Dinheiro centavos={caixa.saidas} />}
          detalhe={<Sigilo>{caixa.qtdSaidas} lançamentos</Sigilo>} />
        {caixa.final !== null ? (
          <Kpi rotulo="Saldo final" valor={<Dinheiro centavos={caixa.final} destaque />}
            secundario={{ rotulo: "Variação", valor: <Dinheiro centavos={caixa.variacao} /> }}
            ajuda="Saldo anterior mais entradas e menos saídas até o último dia selecionado." />
        ) : (
          <Kpi rotulo="Variação do caixa" valor={<Dinheiro centavos={caixa.variacao} />}
            detalhe="Entradas menos saídas dos registros visíveis" />
        )}
      </div>
      {pode(acesso, "financeiro.ver") && (caixa.qtdRecebimentos + caixa.qtdPagamentos > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-tinta-suave">
          <span>Baixas dos títulos Widesys por data de pagamento</span>
          <Sigilo>{caixa.qtdRecebimentos} recebimentos · <Dinheiro centavos={caixa.recebimentos} /></Sigilo>
          <Sigilo>{caixa.qtdPagamentos} pagamentos · <Dinheiro centavos={caixa.pagamentos} /></Sigilo>
          <span>As baixas já vinculadas ao caixa contam uma única vez.</span>
        </div>
      )}
    </section>
  );
}
