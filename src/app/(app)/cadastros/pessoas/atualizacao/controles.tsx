"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import { processarConvite } from "./actions";

type Item = {id:string; nome:string; papel:string; situacao:string; origem:string};
const chave = (s:string) => s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim();

export function ListaClientes({ itens, selecionado }: { itens: Item[]; selecionado?:string }) {
  const [q, buscar] = useState("");
  const [filtro, filtrar] = useState("");
  const visiveis = itens.filter(i => (!filtro || i.situacao === filtro) && chave(i.nome+" "+i.papel).includes(chave(q)));
  const contagem = (s:string) => itens.filter(i => i.situacao === s).length;
  return <>
    <div className="space-y-3 border-b border-contorno p-4">
      <h2 className="text-base font-bold">Escolha o cliente</h2>
      <input className={inputBase+" w-full"} type="search" value={q} onChange={e => buscar(e.target.value)} placeholder="Buscar por nome ou papel" aria-label="Buscar cliente"/>
      <div className="flex flex-wrap gap-1.5">
        {["", "Conferir", "Aguardando", "Aprovado"].map(s =>
          <button key={s} type="button" aria-pressed={s === filtro} onClick={() => filtrar(s)}
            className={"rounded-full border px-2.5 py-1.5 text-xs font-medium "+(s === filtro ? "border-oliva-escura bg-oliva-escura text-white" : "border-contorno hover:bg-fundo")}>
            {s || "Todos"} · {s ? contagem(s) : itens.length}
          </button>)}
      </div>
    </div>
    <div key={filtro+q} className="max-h-[38vh] overflow-y-auto overscroll-contain lg:max-h-[60vh]">
      {!visiveis.length && <p className="p-5 text-sm text-tinta-suave">Nenhum cliente neste filtro.</p>}
      {visiveis.map(i => <Link key={i.id} href={"?pessoa="+encodeURIComponent(i.id)+"#cliente"} prefetch={false}
        aria-current={selecionado === i.id ? "page" : undefined}
        className={"block border-b border-contorno px-4 py-3 last:border-b-0 hover:bg-fundo "+(selecionado === i.id ? "bg-emerald-50 shadow-[inset_3px_0_0_var(--color-oliva)]" : "")}>
        <span className="block text-[13px] font-semibold wrap-anywhere">{i.nome}</span>
        <span className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-tinta-suave">
          <span>{i.papel} · {i.origem}</span>
          <span className={i.situacao === "Conferir" ? "font-bold text-amber-800" : i.situacao === "Aprovado" ? "font-semibold text-oliva-escura" : ""}>{i.situacao}</span>
        </span>
      </Link>)}
    </div>
  </>;
}

export function Operacao({ campos, rotulo, confirmar, secundaria=false }: {
  campos:Record<string,string>; rotulo:string; confirmar?:string; secundaria?:boolean;
}) {
  const [estado, executar, pendente] = useActionState(processarConvite, null);
  return <form action={executar} className="space-y-2">
    {Object.entries(campos).map(([k,v]) => <input type="hidden" key={k} name={k} value={v}/>)}
    {confirmar && <label className="flex items-start gap-2 text-xs leading-relaxed">
      <input className="mt-0.5 size-4 shrink-0 accent-oliva-escura" type="checkbox" required name="confirmar" value="sim"/>{confirmar}
    </label>}
    <button type="submit" disabled={pendente} className={(secundaria ? btnSecundario : btnPrimario)+" disabled:opacity-60"}>{pendente ? "Processando…" : rotulo}</button>
    {estado && <p role="status" className={"text-xs font-semibold "+(estado.erro ? "text-red-700" : "text-oliva-escura")}>{estado.mensagem}</p>}
  </form>;
}

export function CopiarLink({link}: {link:string}) {
  const [copiado, indicar] = useState("");
  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      indicar("Link copiado");
    } catch { indicar("manual"); }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className={btnSecundario} onClick={copiar}>Copiar link pessoal</button>
    <span role="status" className="text-xs text-oliva-escura">{copiado === "manual" ? "Selecione e copie o link abaixo." : copiado}</span>
    {copiado === "manual" && <input className={inputBase+" w-full"} aria-label="Link individual" readOnly value={link} onFocus={e => e.target.select()}/>}
  </div>;
}
