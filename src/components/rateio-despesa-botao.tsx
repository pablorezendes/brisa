"use client";

import dynamic from "next/dynamic";
import { createContext, useContext, useState, type ReactNode } from "react";
import { btnPrimario } from "@/components/ui";

const RateioDespesaModal = dynamic(() => import("./rateio-despesa-modal").then(modulo => modulo.RateioDespesaModal), { ssr: false, loading: () => <span role="status" className="text-xs text-tinta-suave">Preparando despesa…</span> });

type SelecaoDespesa = { origemChave?: string; id?: string; pagar?: boolean };
const ContextoDespesa = createContext<{ selecao: SelecaoDespesa | null; abrir: (selecao: SelecaoDespesa) => void } | null>(null);

/** A janela permanece aberta ao atualizar a listagem. */
export function ProvedorRateioDespesa({ children }: { children: ReactNode }) {
  const [selecao, setSelecao] = useState<SelecaoDespesa | null>(null);
  return <ContextoDespesa.Provider value={{ selecao, abrir: setSelecao }}>
    {children}
    {selecao && <RateioDespesaModal selecao={selecao} aoFechar={() => setSelecao(null)} />}
  </ContextoDespesa.Provider>;
}

export function RateioDespesaBotao({ origemChave, id, compacto = false, pagar = false }: SelecaoDespesa & { compacto?: boolean }) {
  const contexto = useContext(ContextoDespesa);
  const [abertoLocal, setAbertoLocal] = useState(false);
  if (!origemChave?.startsWith("WIDESYS:PAGAR:") && !id) return null;
  const selecao = { origemChave, id, pagar: Boolean(pagar && id && !origemChave) };
  const aberto = contexto ? Boolean(contexto.selecao && contexto.selecao.origemChave === origemChave && contexto.selecao.id === id) : abertoLocal;
  return <>
    <button type="button" aria-haspopup="dialog" aria-expanded={aberto} disabled={contexto ? Boolean(contexto.selecao) : abertoLocal} onClick={() => contexto ? contexto.abrir(selecao) : setAbertoLocal(true)} className={compacto ? "inline-flex min-h-8 items-center rounded-md px-2 py-1 text-xs font-semibold text-oliva-escura hover:bg-oliva/5 hover:underline" : btnPrimario}>{selecao.pagar ? "Registrar pagamento" : "Organizar despesa"}</button>
    {!contexto && abertoLocal && <RateioDespesaModal selecao={selecao} aoFechar={() => setAbertoLocal(false)} />}
  </>;
}
