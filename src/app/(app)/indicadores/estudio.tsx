"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { BotaoSigilo } from "@/components/botao-sigilo";
import { Icone } from "./icones";
import { Slide } from "./slide";
import { Apresentacao } from "./apresentacao";
import { Catalogo, EscolherPeriodo, type Datas } from "./escolhas";
import { montarRoteiro, mover, nomes, type Roteiro } from "./roteiro";
import type { Indicador } from "./tipos";
import s from "./indicadores.module.css";

const vazio = () => null;
const assinar = () => () => {};
function carregar(chave: string) {
  try { return localStorage.getItem(chave); } catch { return null; }
}

export function Estudio({ usuario, periodo, atalhos, indicadores }: Datas & { usuario: string; indicadores: Indicador[] }) {
  const chave = "brisa:indicadores:v1:" + usuario;
  const salvo = useSyncExternalStore(assinar, () => carregar(chave), vazio);
  const [edicao, editar] = useState<string | null>(null);
  const [ativo, selecionar] = useState("");
  const [temporario, avisar] = useState(false);
  const [arrastado, arrastar] = useState(-1);
  const [destino, apontar] = useState(-1);
  const [menu, abrirMenu] = useState("");
  const previa = useRef<HTMLElement>(null);
  const [modal, abrir] = useState<"escolher" | "periodo" | "apresentar" | "ampliar" | null>(null);
  const roteiro = montarRoteiro(indicadores, edicao ?? salvo);
  const { ids, formatos, tema } = roteiro;
  const slides = ids.map((id, atual) => {
    const item = indicadores.find(i => i.id === id)!;
    return { item, atual, total: ids.length, tema, formato: formatos[id] ?? item.formatos[0] };
  });
  const indice = Math.max(0, ids.indexOf(ativo));
  const slide = slides[indice];
  const fechar = () => abrir(null);

  function salvar(patch: Partial<Roteiro>) {
    const texto = JSON.stringify({ ...roteiro, ...patch });
    editar(texto);
    abrirMenu("");
    try { localStorage.setItem(chave, texto); avisar(false); } catch { avisar(true); }
  }
  function visualizar(id: string) {
    selecionar(id);
    const painel = previa.current;
    if (!painel) return;
    const { top } = painel.getBoundingClientRect();
    if (top < 60 || top > window.innerHeight * .75) {
      painel.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }
  function aplicar(novos: string[], mostrar = true) {
    const adicionado = novos.find(id => !ids.includes(id));
    const proximo = adicionado ?? (novos.includes(ids[indice]) ? ids[indice] : novos[Math.min(indice, novos.length - 1)]);
    salvar({ ids: novos });
    fechar();
    if (mostrar) requestAnimationFrame(() => visualizar(proximo));
    else selecionar(proximo);
  }
  function reposicionar(de: number, para: number) {
    selecionar(ids[indice]);
    salvar({ ids: mover(ids, de, para) });
  }
  function soltar() {
    arrastar(-1);
    apontar(-1);
  }

  if (!slide) return <div className={s.vazio}>
    <h1>Indicadores</h1><p>Seu perfil precisa de acesso ao financeiro, ao caixa ou à carteira para montar uma apresentação.</p>
  </div>;

  return <div className={s.estudio}>
    <header className={s.topo}>
      <div><p className={s.sobre}>Painel de gestão</p>
        <h1>Indicadores</h1>
        <p>Escolha os gráficos e organize a apresentação para os sócios.</p>
      </div>
      <div className={s.acoes}>
        <BotaoSigilo />
        <button className={s.secundario} onClick={() => abrir("periodo")} aria-label={"Escolher período, " + periodo.rotulo}>
          <Icone tamanho={16} nome="calendario"/>{periodo.rotulo}<Icone nome="baixo" tamanho={14}/>
        </button>
        <button className={s.escolherMobile} onClick={() => abrir("escolher")}>
          <Icone nome="camadas"/> Escolher indicadores ({ids.length})
        </button>
        <button className={s.primario} onClick={() => abrir("apresentar")} title="Apresentar desde o primeiro slide">
          <Icone nome="play" tamanho={16}/>Apresentar
        </button>
      </div>
    </header>
    <div className={s.editor}>
      <aside className={s.roteiro} aria-label="Roteiro da apresentação">
        <div className={s.cabecalho}>
          <h2><Icone nome="camadas"/> Roteiro <span>{ids.length}</span></h2>
          <button type="button" title="Escolher indicadores" onClick={() => abrir("escolher")}>Editar</button>
        </div>
        <ol className={s.slides}>
          {slides.map(({ item, formato, atual }) => <li key={item.id}
            data-ativo={indice === atual} data-destino={destino === atual && destino !== arrastado}
            draggable onDragStart={e => {
              e.dataTransfer.setData("text/plain", item.id);
              e.dataTransfer.effectAllowed = "move";
              arrastar(atual);
              abrirMenu("");
            }} onDragOver={e => { if (arrastado !== -1) { e.preventDefault(); apontar(atual); } }}
            onDrop={e => { e.preventDefault(); if (arrastado !== -1) reposicionar(arrastado, atual); soltar(); }}
            onDragEnd={soltar}>
            <button className={s.escolherSlide} aria-current={indice === atual ? "step" : undefined} onClick={() => visualizar(item.id)}>
              <span className={s.numero}>{String(atual + 1).padStart(2, "0")}</span>
              <span className={s.mini} data-grupo={item.grupo}><Icone nome={formato} tamanho={21}/></span>
              <span className={s.rotuloSlide}><b>{item.titulo}</b><small>{item.vazio ? "Sem dados" : nomes[formato]}</small></span>
            </button>
            <div className={s.acoesSlide} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) abrirMenu(""); }}
              onKeyDown={e => { if (e.key === "Escape") { abrirMenu(""); e.currentTarget.querySelector("button")?.focus(); } }}>
              <button type="button" aria-label={"Opções de " + item.titulo} aria-expanded={menu === item.id}
                onClick={() => abrirMenu(menu === item.id ? "" : item.id)}><Icone nome="menu" /></button>
              {menu === item.id && <div className={s.menuSlide}>
                <button disabled={atual === 0} onClick={() => reposicionar(atual, atual - 1)}><Icone nome="cima" />Mover para cima</button>
                <button disabled={atual === ids.length - 1} onClick={() => reposicionar(atual, atual + 1)}><Icone nome="baixo" />Mover para baixo</button>
                <button disabled={ids.length === 1} onClick={() => aplicar(ids.filter(id => id !== item.id), false)}><Icone nome="fechar" />Remover slide</button>
              </div>}
            </div>
          </li>)}
        </ol>
        <button className={s.adicionar} onClick={() => abrir("escolher")}><Icone nome="mais" />Adicionar indicadores</button>
        <p className={s.instrucao}><Icone nome="arrastar" tamanho={16} /> Arraste para reordenar</p>
      </aside>
      <section className={s.prev} ref={previa} aria-label="Prévia do slide">
        <div className={s.moldura}>
          <div className={s.quadro}><Slide {...slide} /></div>
          <div className={s.ferramentas}>
            <span>Prévia</span>
            <div>
              <button aria-label="Slide anterior" onClick={() => selecionar(ids[indice - 1])} disabled={!indice}><Icone nome="antes" tamanho={15} /></button>
              <b>{indice + 1} de {ids.length}</b>
              <button aria-label="Próximo slide" onClick={() => selecionar(ids[indice + 1])} disabled={indice === ids.length - 1}><Icone nome="depois" tamanho={15}/></button>
            </div>
            <button title="Apresentar a partir deste slide" onClick={() => abrir("ampliar")}><Icone nome="expandir" tamanho={16}/> Ampliar</button>
          </div>
        </div>
        <div className={s.opcoes}>
          <div role="group" aria-label="Tipo de gráfico">
            <h3>Tipo de gráfico</h3>
            <div className={s.formatos}>{slide.item.formatos.map(f =>
              <button key={f} aria-pressed={slide.formato === f}
                onClick={() => salvar({ formatos: { ...formatos, [slide.item.id]: f } })}>
                <Icone nome={f} tamanho={18} />{nomes[f]}
              </button>)}</div>
          </div>
          <div role="group" aria-label="Tema da apresentação">
            <h3>Tema</h3>
            <div className={s.formatos}>
              <button aria-pressed={tema === "noite"} aria-label="Tema escuro" title="Escuro" onClick={() => salvar({tema:"noite"})}><Icone nome="lua"/></button>
              <button aria-pressed={tema === "dia"} aria-label="Tema claro" title="Claro" onClick={() => salvar({tema:"dia"})}><Icone nome="sol"/></button>
            </div>
          </div>
        </div>
        <div className={s.salvamento}>
          <span role="status"><Icone nome={temporario ? "info" : "ok"} tamanho={14}/>
            {temporario ? "Roteiro disponível só nesta página." : edicao || salvo ? "Roteiro salvo neste navegador" : "As alterações ficam salvas neste navegador"}
          </span>
          <span>Dados agregados · sem informações pessoais</span>
        </div>
      </section>
    </div>
    {modal === "escolher" && <Catalogo lista={indicadores} ids={ids} fechar={fechar} aplicar={aplicar} />}
    {modal === "periodo" && <EscolherPeriodo periodo={periodo} atalhos={atalhos} fechar={fechar} />}
    {(modal === "apresentar" || modal === "ampliar") && <Apresentacao slides={slides} inicial={modal === "apresentar" ? 0 : indice}
      aoFechar={atual => { selecionar(ids[atual]); fechar(); }} />}
  </div>;
}
