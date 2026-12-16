"use client";

import Link from "next/link";
import { useId, useRef } from "react";
import { IconeMenu } from "@/components/icones-menu";
import type { NavegacaoAcesso } from "@/lib/acesso/politica";
import { novosDisponiveis } from "@/lib/interface/atalhos-operacao";

export function NovoRapido({ acesso, perfil }: { acesso: NavegacaoAcesso; perfil: string }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useId();
  const acoes = novosDisponiveis(acesso, perfil);
  if (!acoes.length) return null;
  const grupos = [
    { titulo: "Financeiro", itens: acoes.filter(a => a.href.endsWith("/novo") && a.href !== "/contratos/novo") },
    { titulo: "Cadastros", itens: acoes.filter(a => a.href.startsWith("/cadastros/") || a.href === "/contratos/novo") },
  ];
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => dialogo.current?.showModal()}
        className="inline-flex items-center gap-2 rounded-lg bg-[#247660] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1b5b4a]">
        <span aria-hidden="true" className="text-lg leading-none">+</span>Novo
      </button>
      <dialog ref={dialogo} aria-labelledby={titulo} className="m-auto max-h-[88dvh] w-[min(94vw,740px)] overflow-y-auto rounded-2xl bg-white p-0 text-[#152d30] shadow-xl backdrop:bg-[#10282b]/50"
        onClick={e => { if (e.target === e.currentTarget) dialogo.current?.close(); }}>
        <div className="p-5 sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <h2 id={titulo} className="text-base font-bold tracking-tight sm:text-xl">O que você quer criar?</h2>
            <button type="button" className="shrink-0 whitespace-nowrap rounded-lg border border-[#dbe4e6] px-3 py-2 text-sm font-medium" onClick={() => dialogo.current?.close()}>Fechar ×</button>
          </div>
          {grupos.map(grupo => grupo.itens.length > 0 && (
            <section key={grupo.titulo} className="mt-5">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#4e6967]">{grupo.titulo}</h3>
              <div className="grid gap-2 sm:grid-cols-3">
                {grupo.itens.map(item => (
                  <Link key={item.href} href={item.href} prefetch={false} onClick={() => dialogo.current?.close()}
                    className="flex items-center gap-3 rounded-xl border border-[#dbe5e5] p-3 hover:border-[#32826d] hover:bg-[#f3faf7] focus-visible:outline-[#247660] sm:flex-col sm:items-start">
                    <span className="text-[#247660]"><IconeMenu nome={item.icone} tamanho={21} /></span>
                    <span><span className="block text-sm font-semibold">{item.nome}</span><span className="mt-0.5 block text-xs text-[#51666b]">{item.descricao}</span></span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </dialog>
    </>
  );
}
