"use client";
import { useState } from "react";
import { btnPrimario, inputBase } from "@/components/ui";
import { diasDoMes, type JanelaFluxo } from "@/lib/relatorios/fluxo";

export function FiltroFluxo({ janela, contas }: { janela: JanelaFluxo; contas: {id:string; nome:string}[] }) {
  const mes = janela.de.slice(0,7);
  const dias = diasDoMes(mes);
  const [intervalo, setIntervalo] = useState(dias.de !== janela.de || dias.ate !== janela.ate);
  return <form className="flex flex-wrap items-end gap-3 p-4 text-xs font-semibold" action="/caixa/fluxo">
    <label className="min-w-0 grow">Conta
      <select name="conta" className={inputBase+" mt-1 block w-full"} defaultValue={janela.conta}>
        {contas.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
      </select>
    </label>
    <label>Período
      <select value={intervalo ? "intervalo" : "mes"} onChange={e => setIntervalo(e.target.value === "intervalo")} className={inputBase+" mt-1 block"}>
        <option value="mes">Mês completo</option><option value="intervalo">Intervalo de datas</option>
      </select>
    </label>
    {intervalo ? <>
      <label>De<input className={inputBase+" mt-1 block"} required name="de" type="date" defaultValue={janela.de} /></label>
      <label>Até<input className={inputBase+" mt-1 block"} required name="ate" type="date" defaultValue={janela.ate} /></label>
    </> : <label>Mês de lançamento<input className={inputBase+" mt-1 block"} required name="mes" type="month" defaultValue={mes} /></label>}
    <button className={btnPrimario+" min-h-10"}>Ver relatório</button>
  </form>;
}
