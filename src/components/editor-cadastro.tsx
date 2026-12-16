"use client";

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { btnPrimario, btnSecundario } from "./ui";

type Cabecalho = { titulo: string; descricao: string; children: ReactNode };

export function JanelaCadastro({ titulo, descricao, children, ocupado, fechar }: Cabecalho & {
  ocupado: boolean;
  fechar: () => void;
}) {
  const id = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const elemento = dialogo.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    elemento?.showModal();
    elemento?.querySelector<HTMLElement>("input:not([type=hidden]):not(:disabled),select:not(:disabled)")?.focus({ preventScroll: true });
    return () => { elemento?.close(); document.body.style.overflow = overflow; };
  }, []);

  return <dialog
    ref={dialogo}
    className="janela-financeira editor-empreendimento"
    aria-labelledby={id}
    aria-describedby={id + "-descricao"}
    onCancel={(e) => { e.preventDefault(); if (!ocupado) fechar(); }}
  >
    <header className="janela-financeira-cabecalho">
      <div>
        <h2 id={id} className="text-xl font-bold tracking-tight text-tinta">{titulo}</h2>
        <p id={id + "-descricao"} className="mt-1 text-xs leading-relaxed text-tinta-suave">{descricao}</p>
      </div>
      <button type="button" aria-label="Fechar cadastro" disabled={ocupado} onClick={fechar} className="h-9 w-9 shrink-0 rounded-lg border border-contorno text-xl hover:bg-papel disabled:opacity-50">×</button>
    </header>
    {children}
  </dialog>;
}

export function EditorCadastro({ titulo, descricao, retorno, confirmar, salvar, children }: Cabecalho & {
  retorno: string;
  confirmar: string;
  salvar: (dados: FormData) => Promise<{ ok?: string; erro?: string; pessoaId?: string }>;
}) {
  const router = useRouter();
  const [pendente, enviar] = useTransition();
  const [erro, setErro] = useState("");
  const [descartar, setDescartar] = useState(false);
  const alterado = useRef(false);
  const bloqueado = useRef(false);
  const cancelar = () => router.replace(retorno, { scroll: false });

  return <JanelaCadastro titulo={titulo} descricao={descricao} ocupado={pendente} fechar={() => {
    if (bloqueado.current) return;
    if (alterado.current) setDescartar(true);
    else cancelar();
  }}>
    <form className="flex min-h-0 flex-col" aria-busy={pendente} onChange={() => {
      alterado.current = true;
      setDescartar(false);
    }} onSubmit={(e) => {
      e.preventDefault();
      if (bloqueado.current || descartar) return;
      const dados = new FormData(e.currentTarget);
      bloqueado.current = true;
      setErro("");
      enviar(async () => {
        try {
          const resultado = await salvar(dados);
          if (!resultado.ok) {
            setErro(resultado.erro || "Confira os dados e tente novamente.");
            return;
          }
          const destino = resultado.pessoaId ? "/cadastros/pessoas/" + encodeURIComponent(resultado.pessoaId) : retorno;
          router.replace(destino + (destino.includes("?") ? "&" : "?") + new URLSearchParams({ ok: resultado.ok }));
        } catch {
          setErro("Não foi possível confirmar a gravação. Verifique a conexão e confira a lista antes de tentar novamente.");
        } finally {
          bloqueado.current = false;
        }
      });
    }}>
      <fieldset disabled={pendente} className="janela-financeira-conteudo grid min-w-0 gap-4">{children}</fieldset>
      <footer className="janela-financeira-rodape">
        {erro && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{erro}</p>}
        {descartar ? <>
          <p role="alert" className="mb-3 text-sm font-semibold">Descartar as alterações?</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={btnSecundario} onClick={cancelar}>Descartar</button>
            <button type="button" className={btnPrimario} onClick={() => setDescartar(false)}>Continuar editando</button>
          </div>
        </> : <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={pendente} className={btnSecundario} onClick={() => alterado.current ? setDescartar(true) : cancelar()}>Cancelar</button>
          <button type="submit" disabled={pendente} className={btnPrimario}>{pendente ? "Salvando…" : confirmar}</button>
        </div>}
      </footer>
    </form>
  </JanelaCadastro>;
}
