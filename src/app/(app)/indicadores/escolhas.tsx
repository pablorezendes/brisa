"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { type Periodo, MAX_MESES_PERIODO, mesesEntre } from "@/lib/dominio/periodo";
import { normalizar } from "@/lib/dominio/normalizacao";
import { Icone } from "./icones";
import type { Indicador } from "./tipos";
import s from "./indicadores.module.css";

function Janela({ titulo, fechar, children }: { titulo: string; fechar: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = ref.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  return <dialog ref={ref} onCancel={fechar} className={s.janela} aria-label={titulo}
    onClick={e => { if (e.target === e.currentTarget) fechar(); }}>
    <section>
      <header><h2>{titulo}</h2><button type="button" onClick={fechar} aria-label="Fechar"><Icone nome="fechar" /></button></header>
      {children}
    </section>
  </dialog>;
}

type Selecao = {
  lista: Indicador[]; ids: string[]; fechar: () => void; aplicar: (novos: string[]) => void;
};

export function Catalogo({ lista, ids, fechar, aplicar }: Selecao) {
  const [marcados, atualizar] = useState(ids);
  const [busca, buscar] = useState("");
  const termo = normalizar(busca);
  const disponiveis = lista.filter(i => normalizar(i.grupo + " " + i.titulo + " " + i.criterio).includes(termo));
  const resultados = new Set(disponiveis.map(i => i.id));
  const todos = disponiveis.length > 0 && disponiveis.every(i => marcados.includes(i.id));
  return <Janela titulo="Escolher indicadores" fechar={fechar}>
    <div className={s.selecao}>
      <p>Marque o que os sócios vão ver. Cada indicador vira um slide.</p>
      <div className={s.busca}><Icone nome="busca" />
        <input type="search" placeholder="Buscar indicador" value={busca} aria-label="Buscar indicador" onChange={e => buscar(e.target.value)} />
      </div>
      <div className={s.linha}>
        <b>{marcados.length} de {lista.length} selecionados</b>
        <button type="button" disabled={!resultados.size} onClick={() => atualizar(todos
          ? marcados.filter(id => !resultados.has(id)) : [...new Set([...marcados, ...resultados])])}>
          {termo ? (todos ? "Desmarcar resultados" : "Marcar resultados") : (todos ? "Limpar seleção" : "Selecionar todos")}
        </button>
      </div>
    </div>
    <div className={s.listaItens}>
      {!disponiveis.length && <p>Nenhum indicador encontrado.</p>}
      {Array.from(new Set(disponiveis.map(i => i.grupo))).map(grupo => <div key={grupo}>
        <h3>{grupo}</h3>
        {disponiveis.filter(i => i.grupo === grupo).map(item => <label key={item.id}>
          <input type="checkbox" checked={marcados.includes(item.id)} onChange={e => atualizar(e.target.checked
            ? [...marcados, item.id] : marcados.filter(id => id !== item.id))} />
          <Icone nome={item.formatos[0]} tamanho={21} />
          <span><b>{item.titulo}</b><small>{item.criterio}</small></span>
          {item.vazio && <em>Sem dados</em>}
        </label>)}
      </div>)}
    </div>
    <footer><button onClick={fechar} className={s.secundario}>Cancelar</button>
      <button disabled={!marcados.length} className={s.primario} onClick={() => aplicar(marcados)}>
        <Icone nome="ok"/> Aplicar seleção ({marcados.length})
      </button>
    </footer>
  </Janela>;
}

export type Datas = { periodo: Periodo; atalhos: { rotulo: string; de: string; ate: string }[] };

export function EscolherPeriodo({ periodo, atalhos, fechar }: Datas & { fechar: () => void }) {
  const router = useRouter();
  const [de, inicio] = useState(periodo.de);
  const [ate, fim] = useState(periodo.ate);
  const erro = !de || !ate ? "Preencha as duas datas." : de > ate ? "A data inicial deve vir antes da final."
    : mesesEntre(de.slice(0, 7), ate.slice(0, 7)).length > MAX_MESES_PERIODO ? "Escolha até 60 meses." : "";
  return <Janela titulo="Período da apresentação" fechar={fechar}>
    <form onSubmit={e => {
      e.preventDefault();
      if (!erro) {
        router.push("/indicadores?" + new URLSearchParams({ de, ate }), { scroll: false });
        fechar();
      }
    }}>
      <div className={s.selecao}>
        <div className={s.atalhos}>
          {atalhos.map(a => <button type="button" key={a.rotulo} aria-pressed={a.de === de && a.ate === ate}
            onClick={() => { inicio(a.de); fim(a.ate); }}>{a.rotulo}</button>)}
        </div>
        <div className={s.datas}>
          <label>Data inicial<input type="date" required min="1900-01-01" max="2100-12-31" value={de} onChange={e => inicio(e.target.value)} /></label>
          <label>Data final<input type="date" required min="1900-01-01" max="2100-12-31" value={ate} onChange={e => fim(e.target.value)} /></label>
        </div>
        {erro && <strong role="alert">{erro}</strong>}
        <p>Os slides da carteira mostram a posição atual. Os demais usam o período escolhido.</p>
      </div>
      <footer><button type="button" className={s.secundario} onClick={fechar}>Cancelar</button>
        <button className={s.primario} disabled={!!erro}>Aplicar período</button></footer>
    </form>
  </Janela>;
}
