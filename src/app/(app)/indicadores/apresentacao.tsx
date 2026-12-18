"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BotaoSigilo } from "@/components/botao-sigilo";
import { Icone } from "./icones";
import { Slide, type Quadro } from "./slide";
import s from "./indicadores.module.css";

type Props = { slides: Quadro[]; inicial: number; aoFechar: (indice: number) => void };

export function Apresentacao({ slides, inicial, aoFechar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const palco = useRef<HTMLDivElement>(null);
  const toque = useRef<{x: number; y: number} | null>(null);
  const [indice, ir] = useState(inicial);
  const [automatico, tocar] = useState(false);
  const [segundos, definir] = useState(15);
  const [telaCheia, expandir] = useState(false);
  const total = slides.length;
  const ultimo = indice === total - 1;
  const mover = useCallback((destino: number) => {
    tocar(false);
    ir(Math.min(total - 1, Math.max(0, destino)));
  }, [total]);

  // Abrir antes de o gráfico medir a área disponível para a animação.
  useLayoutEffect(() => {
    const modal = dialogo.current!;
    const elemento = palco.current!;
    const corpo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    modal.showModal();
    elemento.focus({ preventScroll: true });
    const mudou = () => expandir(document.fullscreenElement === elemento);
    document.addEventListener("fullscreenchange", mudou);
    // O modo de apresentação também funciona em navegadores sem Fullscreen API.
    if (document.fullscreenEnabled && !document.fullscreenElement) void elemento.requestFullscreen().catch(() => {});
    return () => {
      document.removeEventListener("fullscreenchange", mudou);
      if (document.fullscreenElement === elemento) void document.exitFullscreen().catch(() => {});
      modal.close();
      document.body.style.overflow = corpo;
    };
  }, []);

  useEffect(() => {
    if (!automatico) return;
    const relogio = window.setTimeout(() => {
      if (ultimo) tocar(false);
      else ir(indice + 1);
    }, segundos * 1000);
    return () => window.clearTimeout(relogio);
  }, [automatico, segundos, indice, ultimo]);

  function alternar() {
    if (!automatico && ultimo) ir(0);
    tocar(!automatico);
  }

  return <dialog ref={dialogo} className={s.apresentacao} aria-label="Apresentação de indicadores"
    onCancel={e => { e.preventDefault(); aoFechar(indice); }}
    onKeyDown={e => {
      if (e.target instanceof HTMLSelectElement || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") mover(indice + 1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") mover(indice - 1);
      else if (e.key === "Home") mover(0);
      else if (e.key === "End") mover(total - 1);
      else if (e.key === " " && total > 1 && !(e.target instanceof HTMLButtonElement)) alternar();
      else return;
      e.preventDefault();
    }}>
    <div className={s.palco} data-tema={slides[indice].tema} ref={palco} tabIndex={-1}>
      <div className={s.projecao}
        onTouchStart={e => { const t = e.touches[0]; toque.current = { x: t.clientX, y: t.clientY }; }}
        onTouchEnd={e => {
          if (!toque.current || slides[indice].formato === "tabela") return;
          const t = e.changedTouches[0];
          const dx = t.clientX - toque.current.x;
          if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(t.clientY - toque.current.y) * 2) mover(indice + (dx < 0 ? 1 : -1));
          toque.current = null;
        }}>
        <Slide {...slides[indice]} />
      </div>
      <div className={s.progresso}><div style={{ width: (indice + 1) / total * 100 + "%" }} /></div>
      <div className={s.comandos}>
        <div className={s.grupo}>
          <BotaoSigilo />
          {total > 1 && <>
            <button type="button" onClick={alternar} title={automatico ? "Pausar" : "Avançar automaticamente"} aria-pressed={automatico}>
              <Icone nome={automatico ? "pausa" : "play"} tamanho={16} />{automatico ? "Pausar" : "Automático"}
            </button>
            <select aria-label="Tempo por slide" value={segundos} onChange={e => definir(Number(e.target.value))}>
              {[10, 15, 30, 60].map(t => <option key={t} value={t}>{t} s</option>)}
            </select>
          </>}
        </div>
        <div className={s.grupo}>
          <button onClick={() => mover(indice - 1)} disabled={!indice} aria-label="Slide anterior"><Icone nome="antes" /></button>
          <span aria-live="polite">{indice + 1} / {total}</span>
          <button onClick={() => mover(indice + 1)} disabled={ultimo} aria-label="Próximo slide"><Icone nome="depois" /></button>
        </div>
        <div className={s.grupo}>
          {!telaCheia && document.fullscreenEnabled && <button aria-label="Tela cheia" title="Tela cheia" onClick={() => void palco.current?.requestFullscreen?.().catch(() => {})}>
            <Icone nome="expandir" />
          </button>}
          <button onClick={() => aoFechar(indice)} aria-label="Sair da apresentação"><Icone nome="fechar" />Sair</button>
        </div>
      </div>
    </div>
  </dialog>;
}
