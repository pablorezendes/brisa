import type { Instrumentation } from "next";
import { diagnosticoRequisicao } from "./lib/diagnostico-seguro";

/** No processo Node persistente do Brisa. As réplicas disputam cada tarefa no banco. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.FISCAL_FILA_ATIVA === "1" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { iniciarFilaFiscal } = await import("./lib/fiscal/fila-aluguel");
    iniciarFilaFiscal();
  }
}

/** Somente metadados técnicos; sem mensagem, stack, headers, query ou payload. */
export const onRequestError: Instrumentation.onRequestError = (erro, request, context) => {
  console.error(JSON.stringify(diagnosticoRequisicao(erro, request, context)));
};
