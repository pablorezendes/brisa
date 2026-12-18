"use client";

import { useState } from "react";
import { campoConta, DadosConta, FormularioNovaConta, type AcaoNovaConta } from "@/components/formulario-nova-conta";
import { normalizar } from "@/lib/dominio/normalizacao";

export function FormularioReceber({ acao, cancelar, contratos, empreendimentos, hoje, permiteReceber }: {
  acao: AcaoNovaConta; cancelar: string; contratos: { valor: string; rotulo: string }[];
  empreendimentos: { id: string; nome: string }[];
  hoje: string; permiteReceber: boolean;
}) {
  const [valor, setValor] = useState("");
  const [filtro, setFiltro] = useState("");
  const [contratoId, setContratoId] = useState("");
  const [aluguel, setAluguel] = useState(false);
  const importado = contratoId.startsWith("WIDESYS:");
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
        <select className={campoConta} name="contratoId" required value={contratoId} onChange={e => { setContratoId(e.target.value); setAluguel(false); }}>
          <option value="" disabled>Selecione o contrato</option>
          {disponiveis.map(contrato => <option key={contrato.valor} value={contrato.valor}>{contrato.rotulo}</option>)}
        </select>
        {busca && <span role="status" className="mt-1 block text-xs font-normal text-tinta-suave">
          {disponiveis.length === 0 ? "Nenhum contrato encontrado. Tente outro nome ou limpe a busca."
            : disponiveis.length === 1 ? "1 contrato encontrado." : disponiveis.length + " contratos encontrados."}
        </span>}
      </label>
      <DadosConta tipo="RECEBER" hoje={hoje} valor={valor} aoAlterar={setValor} />
      {contratoId && <fieldset className="rounded-xl border border-contorno p-4 sm:col-span-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="aluguel" value="sim" checked={aluguel} onChange={e => setAluguel(e.target.checked)} />
          Esta cobrança inclui aluguel
        </label>
        <p className="mt-1 text-xs text-tinta-suave">Marque também para aluguel sem IPTU ou condomínio. A automação fiscal, quando configurada, usa esta indicação.</p>
        {aluguel && <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {importado && <label className="text-sm font-semibold sm:col-span-2">Empreendimento do aluguel
            <select required className={campoConta} name="empreendimentoId" defaultValue="">
              <option disabled value="">Selecione o empreendimento</option>
              {empreendimentos.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </label>}
          <p className="text-xs text-tinta-suave sm:col-span-2">Informe apenas os repasses já incluídos no valor total. Deixe em branco se não houver.</p>
          <label className="text-sm font-semibold">IPTU (R$)<input className={campoConta} name="iptu" inputMode="decimal" placeholder="0,00" /></label>
          <label className="text-sm font-semibold">Condomínio (R$)<input className={campoConta} name="cond" inputMode="decimal" placeholder="0,00" /></label>
        </div>}
      </fieldset>}
    </div>
  </FormularioNovaConta>;
}
