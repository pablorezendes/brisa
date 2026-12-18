"use client";

import { useState } from "react";
import { inputBase } from "@/components/ui";
import { normalizar } from "@/lib/dominio/normalizacao";

type Regra = { tipo: string; ibge: string; consumidorFinal: string; proprietarioId: string };
type Props = {
  contratos: { chave: string; rotulo: string; detalhe: string }[];
  selecao: Record<string, Regra>;
  proprietarios: { id: string; nome: string }[];
};

const campo = `${inputBase} mt-1.5 block w-full min-w-0 font-normal`;
const rotulo = "block min-w-0 text-xs font-semibold text-tinta";

function regraInicial(chave: string, proprietarios: Props["proprietarios"], salva?: Regra): Regra {
  const brisa = chave.startsWith("BRISA:");
  const tipo = brisa ? "ADMINISTRACAO" : salva && ["ADMINISTRACAO", "RESIDENCIAL", "COMERCIAL"].includes(salva.tipo) ? salva.tipo : "";
  const manter = tipo && salva?.tipo === tipo;
  return {
    tipo,
    ibge: manter ? salva.ibge : "",
    consumidorFinal: manter && ["0", "1"].includes(salva.consumidorFinal) ? salva.consumidorFinal : "",
    proprietarioId: manter && brisa && proprietarios.some(p => p.id === salva.proprietarioId) ? salva.proprietarioId : "",
  };
}

function incompleta(chave: string, regra: Regra) {
  return !regra.tipo || !regra.consumidorFinal || (chave.startsWith("BRISA:") && !regra.proprietarioId)
    || (!!regra.ibge && !/^[0-9]{7}$/.test(regra.ibge));
}

export function RegrasContratos({ contratos, selecao, proprietarios }: Props) {
  const [busca, buscar] = useState("");
  const [somenteMarcados, filtrar] = useState(false);
  const elegiveis = contratos.filter(c => c.chave.startsWith("WIDESYS:") || c.chave.startsWith("BRISA:"));
  const [regras, definir] = useState<Record<string, Regra>>(() => Object.fromEntries(
    elegiveis.filter(c => selecao[c.chave]).map(c => [c.chave, regraInicial(c.chave, proprietarios, selecao[c.chave])]),
  ));
  const marcados = Object.keys(regras).length;
  const pendencias = Object.entries(regras).filter(([chave, regra]) => incompleta(chave, regra)).length;
  const termo = normalizar(busca);
  const visiveis = elegiveis.filter(c => {
    const regra = regras[c.chave];
    // Um campo obrigatório precisa estar visível e receber foco mesmo com filtro.
    if (regra && incompleta(c.chave, regra)) return true;
    return (!somenteMarcados || !!regra) && normalizar(c.rotulo + " " + c.detalhe).includes(termo);
  });

  function alterar(chave: string, regra: Regra | null) {
    definir(atuais => {
      const novas = { ...atuais };
      if (regra) novas[chave] = regra;
      else delete novas[chave];
      return novas;
    });
  }

  return <fieldset className="min-w-0 space-y-3">
    <legend className="text-sm font-bold text-tinta">Quais contratos devem gerar nota?</legend>
    <input type="hidden" name="contratos" value={JSON.stringify(regras)} />
    <p className="text-xs leading-relaxed text-tinta-suave">
      Marque cada contrato que deseja automatizar. Os demais continuam com emissão manual.
      Na administração, o tomador é o proprietário. Na locação própria, é o inquilino.
    </p>
    {elegiveis.length === 0 ? <p className="rounded-lg border border-contorno bg-fundo p-3 text-xs text-tinta-suave">
      Nenhum contrato disponível para configurar.
    </p> : <>
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" aria-label="Buscar contrato" placeholder="Buscar contrato, imóvel ou cliente" autoComplete="off"
          className={`${inputBase} min-w-0 flex-[1_1_16rem]`} value={busca} onChange={e => buscar(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-tinta">
          <input type="checkbox" checked={somenteMarcados} onChange={e => filtrar(e.target.checked)} className="size-4 accent-oliva-escura" />
          Só selecionados
        </label>
        <span role="status" className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-oliva-escura">
          {marcados} de {elegiveis.length} {marcados === 1 ? "selecionado" : "selecionados"}
        </span>
      </div>
      {pendencias > 0 && <p className="text-xs font-medium text-amber-800" role="status">
        {pendencias === 1 ? "Falta configurar 1 contrato." : `Falta configurar ${pendencias} contratos.`}
        {termo && " Os incompletos continuam visíveis durante a busca."}
      </p>}
      <ul className="max-h-[28rem] divide-y divide-contorno overflow-y-auto rounded-xl border border-contorno">
        {!visiveis.length && <li className="flex flex-wrap items-center gap-3 p-4 text-xs text-tinta-suave">
          Nenhum contrato neste filtro.
          <button type="button" className="font-semibold text-oliva-escura underline" onClick={() => { buscar(""); filtrar(false); }}>
            Limpar filtros
          </button>
        </li>}
        {visiveis.map(({ chave, rotulo: nome, detalhe }) => {
          const regra = regras[chave];
          const brisa = chave.startsWith("BRISA:");
          const propria = regra?.tipo === "RESIDENCIAL" || regra?.tipo === "COMERCIAL";
          return <li key={chave} className={`p-3 sm:p-4 ${regra ? "bg-emerald-50/50" : "bg-carta"}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-[1_1_13rem] [overflow-wrap:anywhere]">
                <p className="text-[13px] font-semibold text-tinta">{nome}</p>
                <p className="mt-0.5 text-xs text-tinta-suave">{detalhe}</p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-contorno bg-carta px-3 py-2 text-xs font-semibold text-oliva-escura">
                <input type="checkbox" className="size-4 accent-oliva-escura" checked={!!regra} aria-label={`Incluir ${nome} na emissão automática`}
                  onChange={e => alterar(chave, e.target.checked ? regraInicial(chave, proprietarios) : null)} />
                {regra ? "Selecionado" : "Incluir"}
              </label>
            </div>
            {regra && <fieldset className="mt-3 min-w-0">
              <legend className="sr-only">Regra de {nome}</legend>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {brisa ? <label className={rotulo}>Proprietário da administração
                  <select required value={regra.proprietarioId} className={campo}
                    onChange={e => alterar(chave, { ...regra, proprietarioId: e.target.value, ibge: "", consumidorFinal: "" })}>
                    <option value="">Escolha o tomador</option>
                    {proprietarios.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </select>
                </label> : <label className={rotulo}>Tipo de emissão
                  <select required value={regra.tipo} className={campo}
                    onChange={e => alterar(chave, { tipo: e.target.value, proprietarioId: "", ibge: "", consumidorFinal: "" })}>
                    <option value="">Escolha a operação</option>
                    <option value="ADMINISTRACAO">Administração do imóvel</option>
                    <option value="RESIDENCIAL">Locação própria residencial</option>
                    <option value="COMERCIAL">Locação própria comercial</option>
                  </select>
                </label>}
                <label className={rotulo}>Tomador é consumidor final?
                  <select required value={regra.consumidorFinal} className={campo}
                    onChange={e => alterar(chave, { ...regra, consumidorFinal: e.target.value })}>
                    <option value="">Escolha uma opção</option>
                    <option value="1">Sim</option>
                    <option value="0">Não</option>
                  </select>
                </label>
                <label className={rotulo}>Município do tomador · IBGE
                  <input className={campo} type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{7}" maxLength={7}
                    title="Use 7 dígitos ou deixe em branco para Goiânia identificada no cadastro." placeholder="7 dígitos" value={regra.ibge}
                    onChange={e => alterar(chave, { ...regra, ibge: e.target.value })} />
                  <span className="mt-1 block text-[11px] font-normal text-tinta-suave">Se o cadastro já indicar Goiânia, deixe em branco.</span>
                </label>
              </div>
              {brisa && !proprietarios.length && <p className="mt-2 text-xs text-amber-800">Cadastre o proprietário antes de incluir este contrato.</p>}
              {propria && <p className="mt-2 text-xs leading-relaxed text-tinta-suave">
                A locação própria exige que o emitente detenha 100% do imóvel e que o endereço esteja identificado no Widesys.
              </p>}
            </fieldset>}
          </li>;
        })}
      </ul>
    </>}
  </fieldset>;
}
