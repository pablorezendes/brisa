"use client";

import { useValoresVisiveis } from "@/components/botao-sigilo";
import { exibir, type Tema } from "./roteiro";
import type { Indicador, Formato } from "./tipos";
import { Grafico } from "./grafico";
import { Icone, Marca } from "./icones";
import s from "./indicadores.module.css";

export type Quadro = { item: Indicador; formato: Formato; tema: Tema; atual: number; total: number };

export function Slide({ item, formato, tema, atual, total }: Quadro) {
  const visivel = useValoresVisiveis();
  return <article className={s.slide} data-tema={tema} aria-label={item.titulo}>
    <svg className={s.ondas} viewBox="0 0 500 210" fill="none" aria-hidden="true">
      {Array.from({ length: 14 }, (_, i) =>
        <path key={i} d={`M0 ${-10 + i * 3}C155 ${-38 + i * 2} 245 ${257 - i * 8} 525 ${115 - i * 8}`} />)}
    </svg>
    <div className={s.marca}>
      <div><Marca /><strong>Brisa</strong><span>Reunião de sócios</span></div>
      <span>{item.periodo}</span>
    </div>
    <div key={item.id + item.periodo} className={s.pagina}>
      <h2 aria-live="polite">{item.titulo}</h2>
      <dl className={s.destaques}>
        {item.destaques.map(d => {
          const texto = visivel ? exibir(d.valor, d.unidade) : "••••••";
          return <div key={d.nome}><dt>{d.nome}</dt>
            <dd data-longo={texto.length > 15} aria-label={visivel ? undefined : "Valor oculto"}>{texto}</dd>
          </div>;
        })}
      </dl>
      <div className={s.grafico}>
        <Grafico key={item.id + formato} item={item} formato={formato} visivel={visivel} />
      </div>
    </div>
    <footer className={s.criterio}>
      <Icone nome="info" tamanho={14}/><span>{item.criterio}</span>
      <b>{String(atual + 1).padStart(2, "0")} <em>/</em> {String(total).padStart(2, "0")}</b>
    </footer>
  </article>;
}
