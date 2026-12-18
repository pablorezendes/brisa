"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import { normalizar } from "@/lib/dominio/normalizacao";
import type { ItemComplemento } from "@/lib/fiscal/complementos";
import { salvarComplemento } from "../actions";

const campo = `${inputBase} mt-1.5 block min-w-0 w-full font-normal`;

function pendente(item: ItemComplemento) {
  return item.campos.some(c => c.obrigatorio && !c.valor.trim());
}

function identificacao(item: ItemComplemento) {
  return item.nome + " · " + (item.papel || (item.tipo === "IMOVEL" ? "Imóvel" : "Pessoa"));
}

function Editor({ item, trocar }: { item: ItemComplemento; trocar: () => void }) {
  const { pending } = useFormStatus();
  return <fieldset disabled={pending} className="min-w-0 space-y-4">
    <legend className="sr-only">Complemento fiscal de {item.nome}</legend>
    <input type="hidden" name="chave" value={item.chave} />
    <input type="hidden" name="versao" value={item.versao} />
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-fundo p-3">
      <p className="min-w-0 flex-[1_1_14rem] font-semibold [overflow-wrap:anywhere]">{identificacao(item)}</p>
      <button type="button" className={btnSecundario} onClick={trocar}>Trocar cadastro</button>
    </div>
    <p className="text-tinta-suave">Preencha o que souber. Campos necessários para a nota que ficarem em branco continuam pendentes.</p>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {item.campos.map(c => <label key={c.nome} className="min-w-0 font-semibold text-tinta">
        {c.titulo}
        <input name={c.nome} type={c.nome === "email" ? "email" : "text"} autoComplete="off"
          inputMode={c.nome === "cep" || c.nome === "cpfCnpj" ? "numeric" : undefined}
          defaultValue={c.valor} maxLength={c.max} className={campo} />
      </label>)}
    </div>
    <label className="flex cursor-pointer items-start gap-2 font-semibold text-tinta">
      <input type="checkbox" required name="confirmar" className="mt-0.5 size-4 shrink-0 accent-oliva-escura" />
      Conferi o cadastro selecionado e confirmo os dados informados para uso fiscal.
    </label>
    <div className="flex flex-wrap items-center gap-3">
      <button type="submit" disabled={pending} className={btnPrimario}>{pending ? "Salvando…" : "Salvar complemento fiscal"}</button>
      <span className="text-tinta-suave">Salvar não emite nota nem envia e-mail.</span>
    </div>
  </fieldset>;
}

function Seletor({ itens, inicial }: { itens: ItemComplemento[]; inicial?: string }) {
  const [chave, selecionar] = useState(inicial ?? "");
  const [busca, buscar] = useState("");
  const item = itens.find(i => i.chave === chave);
  if (item) return <form key={item.chave + item.versao} action={salvarComplemento}>
    <Editor item={item} trocar={() => selecionar("")} />
  </form>;

  const termo = normalizar(busca);
  const filtrados = itens.filter(i => normalizar(identificacao(i)).includes(termo));
  const grupos = [
    { nome: "Pendentes", lista: filtrados.filter(pendente) },
    { nome: "Completos", lista: filtrados.filter(i => !pendente(i)) },
  ];
  return <div className="grid min-w-0 gap-3 sm:grid-cols-3">
    <label className="min-w-0 font-semibold text-tinta">Buscar
      <input type="search" placeholder="Nome, imóvel ou papel" autoComplete="off" className={campo}
        value={busca} onChange={e => buscar(e.target.value)} />
    </label>
    <label className="min-w-0 font-semibold text-tinta sm:col-span-2">Pessoa ou imóvel
      <select className={campo} value="" disabled={!filtrados.length} onChange={e => selecionar(e.target.value)}>
        <option value="" disabled>{filtrados.length ? "Escolha um cadastro" : "Nenhum cadastro encontrado"}</option>
        {grupos.map(({ nome, lista }) => lista.length > 0 && <optgroup key={nome} label={`${nome} (${lista.length})`}>
          {lista.map(i => <option key={i.chave} value={i.chave}>{identificacao(i)}</option>)}
        </optgroup>)}
      </select>
    </label>
  </div>;
}

export function Complementos({ itens, inicial }: { itens: ItemComplemento[]; inicial?: string }) {
  const total = itens.filter(pendente).length;
  return <details id="complementos" open={!!inicial} className="scroll-mt-24 rounded-xl border border-contorno">
    <summary className="cursor-pointer bg-fundo p-4 text-[13px] font-semibold text-oliva-escura">
      Completar dados do Widesys · {total === 1 ? "1 cadastro pendente" : `${total} cadastros pendentes`}
    </summary>
    <div className="space-y-4 p-4 text-xs leading-relaxed">
      {!itens.length ? <p className="text-tinta-suave">Nenhum cadastro precisa de complemento fiscal.</p> : <>
        <p className="text-tinta-suave">O Brisa preserva os dados preenchidos no Widesys. Aqui você completa apenas o que falta para a nota, sem alterar o cadastro de origem.</p>
        <Seletor key={inicial} itens={itens} inicial={inicial} />
      </>}
    </div>
  </details>;
}
