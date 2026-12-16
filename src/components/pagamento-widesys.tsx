import { randomUUID } from "node:crypto";
import { registrarPagamentoWidesys } from "@/app/(app)/financeiro/contas-a-pagar/pagamento-actions";
import { hojeISO, formatarDataCurta } from "@/lib/dominio/periodo";
import type { LinhaUnificada } from "@/lib/unificacao/tipos";
import { FormularioPagamentoWidesys } from "./formulario-pagamento-widesys";

export function PagamentoWidesys({ registro, retorno }: { registro: LinhaUnificada; retorno: string }) {
  const saldo = registro.aberto ?? 0;
  return <div className="mx-auto max-w-3xl">
    <div className="mb-4">
      <h3 className="break-words text-base font-bold">{registro.titulo}</h3>
      <p className="mt-1 break-words text-sm text-tinta-suave">
        {["Widesys", registro.vencimento && "Vencimento em " + formatarDataCurta(registro.vencimento), registro.descricao].filter(Boolean).join(" · ")}
      </p>
    </div>
    <FormularioPagamentoWidesys key={registro.chave + ":" + saldo}
      acao={registrarPagamentoWidesys.bind(null, registro.origemId, randomUUID(), saldo, retorno)}
      saldo={saldo} hoje={hojeISO()} />
  </div>;
}
