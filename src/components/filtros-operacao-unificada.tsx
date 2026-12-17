"use client";

import Link from "next/link";
import { btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import { ESTADOS_UNIFICACAO } from "@/components/unificacao-visual";
import { ROTULOS_DOMINIO } from "@/lib/unificacao/tipos";
import { ROTULOS_ORIGEM_DADOS } from "@/lib/unificacao/origens";

/** Somente valores dos filtros e condições de apresentação atravessam esta fronteira. */
type FiltrosOperacaoUnificadaProps = {
  base: string;
  dominio: string;
  dominioFixo: boolean;
  dominiosDisponiveis?: readonly string[];
  financeiro: boolean;
  movimento: boolean;
  baixa: boolean;
  fonteFinanceiraUnica?: boolean;
  q: string;
  origem: string;
  estado: string;
  mes: string;
  de: string;
  ate: string;
  papel: string;
  vencidos: boolean;
  situacao?: string;
  porPagina?: number;
};

export function FiltrosOperacaoUnificada({ base, dominio, dominioFixo, dominiosDisponiveis, financeiro, movimento, baixa, fonteFinanceiraUnica, q, origem, estado, mes, de, ate, papel, vencidos, situacao, porPagina = 25 }: FiltrosOperacaoUnificadaProps) {
  const temFiltrosAvancados = Boolean((!financeiro && (de || ate)) || estado || porPagina !== 25);

  return <form action={base} method="get" className="flex flex-wrap items-end gap-3 border-b border-contorno p-4 [&>label]:min-w-0 [&>label]:flex-[1_1_150px]">
    <label className="text-xs font-semibold text-tinta-suave sm:basis-[280px]!">Buscar<input className={`${inputBase} mt-1 w-full`} name="q" defaultValue={q} placeholder={financeiro ? "Nome ou descrição" : "Nome ou referência"} /></label>
    {!dominioFixo ? fonteFinanceiraUnica ? <input type="hidden" name="dominio" value={dominio} /> : <label className="text-[11px] font-semibold text-tinta-suave">Tipo de registro<select name="dominio" defaultValue={dominio} className={`${inputBase} mt-1 w-full`}>{!dominiosDisponiveis && <option value="">Todos os tipos</option>}{Object.entries(ROTULOS_DOMINIO).filter(([valor]) => !dominiosDisponiveis || dominiosDisponiveis.includes(valor)).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}</select></label> : null}
    {!fonteFinanceiraUnica ? <label className="text-[11px] font-semibold text-tinta-suave">De onde veio<select name="origem" defaultValue={origem} className={`${inputBase} mt-1 w-full`}><option value="">Todas as origens</option>{Object.entries(ROTULOS_ORIGEM_DADOS).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}</select></label> : null}
    {financeiro || movimento || baixa ? <label className="text-[11px] font-semibold text-tinta-suave">Competência<input type="month" name="mes" defaultValue={mes} className={`${inputBase} mt-1 w-full`} /></label> : null}
    {financeiro && <>
      <label className="text-[11px] font-semibold text-tinta-suave">Vencimento de<input type="date" name="de" defaultValue={de} className={`${inputBase} mt-1 w-full`} /></label>
      <label className="text-[11px] font-semibold text-tinta-suave">Vencimento até<input type="date" name="ate" defaultValue={ate} className={`${inputBase} mt-1 w-full`} /></label>
    </>}
    {dominio === "PESSOA" ? <label className="text-[11px] font-semibold text-tinta-suave">Papel<select name="papel" defaultValue={papel} className={`${inputBase} mt-1 w-full`}><option value="">Todos os papéis</option>{["INQUILINO", "PROPRIETARIO", "BENEFICIARIO", "FORNECEDOR", "FIADOR", "AVALISTA", "CORRETOR", "FUNCIONARIO", "COMPRADOR", "INTERESSADO"].map((p) => <option key={p} value={p}>{p.toLocaleLowerCase("pt-BR")}</option>)}</select></label> : null}
    <div className="flex flex-wrap items-end gap-2">
      <button className={btnPrimario}>Aplicar filtros</button><Link prefetch={false} href={base} className={btnSecundario}>Limpar</Link>
    </div>
    {financeiro && (vencidos ? <input type="hidden" name="vencidos" value="1" /> : situacao ? <input type="hidden" name="situacao" value={situacao} /> : null)}
    {financeiro && (de || ate || mes) && <p className="w-full text-xs text-tinta-suave">
      {mes && "Para consultar vencimentos de todas as competências, limpe o campo Competência. "}
      {(de || ate) && "Sem vencimento, usamos o primeiro dia da competência ou, se ela faltar, a data do registro."}
    </p>}
    <details key={`${de}:${ate}:${vencidos}:${estado}`} open={temFiltrosAvancados} className="w-full">
      <summary className="cursor-pointer text-xs font-semibold text-oliva-escura">Mais filtros{temFiltrosAvancados ? " · há filtros aplicados" : ""}</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {financeiro ? <label className="text-[11px] font-semibold text-tinta-suave">Por página<select name="porPagina" defaultValue={porPagina} className={`${inputBase} mt-1 block`} aria-label="Registros por página">{[25, 50, 100].map(tamanho => <option key={tamanho} value={tamanho}>{tamanho}</option>)}</select></label> : null}
        {!fonteFinanceiraUnica ? <label className="text-[11px] font-semibold text-tinta-suave">Situação do cadastro<select name="estado" defaultValue={estado} className={`${inputBase} mt-1 w-full`}><option value="">Todas as situações</option>{Object.entries(ESTADOS_UNIFICACAO).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}</select></label> : null}
        {movimento || baixa ? <><label className="text-[11px] font-semibold text-tinta-suave">Data inicial<input type="date" name="de" defaultValue={de} className={`${inputBase} mt-1 w-full`} /></label><label className="text-[11px] font-semibold text-tinta-suave">Data final<input type="date" name="ate" defaultValue={ate} className={`${inputBase} mt-1 w-full`} /></label></> : null}
        {fonteFinanceiraUnica && <label className="text-xs font-semibold text-tinta-suave">Situação da importação
          <select className={`${inputBase} mt-1 w-full`} name="estado" defaultValue={estado}>
            <option value="">Padrão</option>
            <option value="ATIVO">Disponíveis</option>
            <option value="QUARENTENA">Inconsistências</option>
            <option value="AUSENTE">Ausentes na captura</option>
          </select>
        </label>}
      </div>
      {(movimento || baixa) && <p className="mt-2 text-xs text-tinta-suave">O período considera a data do movimento ou da baixa.</p>}
    </details>
  </form>;
}
