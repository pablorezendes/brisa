"use client";

import { useState } from "react";
import { campoConta, DadosConta, FormularioNovaConta, type AcaoNovaConta } from "@/components/formulario-nova-conta";
import { normalizar } from "@/lib/dominio/normalizacao";

export function FormularioReceber({ acao, cancelar, contratos, hoje, permiteReceber }: {
  acao: AcaoNovaConta; cancelar: string; contratos: { valor: string; rotulo: string }[];
  hoje: string; permiteReceber: boolean;
}) {
  const [valor, setValor] = useState("");
  const [filtro, setFiltro] = useState("");
  const [contratoId, setContratoId] = useState("");
  const busca = normalizar(filtro);
  const disponiveis = busca ? contratos.filter(c => normalizar(c.rotulo).includes(busca)) : contratos;

  return <FormularioNovaConta tipo="RECEBER" acao={acao} cancelar={cancelar} hoje={hoje} permiteBaixa={permiteReceber} valor={valor}>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {contratos.length > 10 && (
        <label className="min-w-0 text-sm font-semibold sm:col-span-2">Buscar contrato (opcional)
          <input type="search" autoComplete="off" className={campoConta} value={filtro}
            placeholder="Digite o nome do inquilino, imóvel ou número do contrato"
            onChange={e => { setFiltro(e.target.value); setContratoId(""); }}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.form?.querySelector("select")?.focus(); } }} />
        </label>
      )}
      <label className="min-w-0 text-sm font-semibold sm:col-span-2">Contrato
        <select className={campoConta} name="contratoId" required value={contratoId} onChange={e => setContratoId(e.target.value)}>
          <option value="" disabled>Selecione o contrato</option>
          {disponiveis.map(contrato => <option key={contrato.valor} value={contrato.valor}>{contrato.rotulo}</option>)}
        </select>
        {busca && <span role="status" className="mt-1 block text-xs font-normal text-tinta-suave">
          {disponiveis.length === 0 ? "Nenhum contrato encontrado. Tente outro nome ou limpe a busca."
            : disponiveis.length === 1 ? "1 contrato encontrado." : disponiveis.length + " contratos encontrados."}
        </span>}
      </label>
      <DadosConta tipo="RECEBER" hoje={hoje} valor={valor} aoAlterar={setValor} />
    </div>
  </FormularioNovaConta>;
}
