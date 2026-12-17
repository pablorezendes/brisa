"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { hrefFinanceiroPeriodo } from "@/lib/consultas/rota-financeira";
import { formatarBRL } from "@/lib/dominio/dinheiro";
import { formatarDataCurta } from "@/lib/dominio/periodo";
import { diasDoMes, mesValido } from "@/lib/relatorios/fluxo";
import type { ModeloRelatorio, Relatorio } from "@/lib/relatorios/tipos";
import { BotaoSigilo } from "./botao-sigilo";
import { btnPrimario, btnSecundario, Card, inputBase, Sigilo } from "./ui";

type Modelo = Omit<ModeloRelatorio,"permissoes">;
type Escolha = {id:string;nome:string};
type Formato = "previa" | "pdf" | "xlsx";
type Intervalo = {de:string;ate:string};
type Pedido = {modelo:Modelo;query:string};
type Props = {
  modelos: Modelo[]; exportar:boolean; hoje:string; inicio:Intervalo; mesInicial?:string;
  atalhos:{href:string;destino:string;filtros?:Record<string,string>}[];
};
const limpar = (s:string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const base = "/api/relatorios/central?";
const rotulos = {periodo:"Período",mensal:"Meses completos",atual:"Posição de hoje",ate:"Até a data final"};

function valor(v:string|number|null,tipo:string = "dinheiro") {
  if (v===null || v==="") return "—";
  if (tipo==="data" && typeof v==="string") return v.length===7 ? v.slice(5)+"/"+v.slice(0,4) : formatarDataCurta(v);
  if (typeof v!=="number" || tipo==="texto") return v;
  if (tipo==="numero") return v.toLocaleString("pt-BR");
  return <Sigilo>{tipo==="percentual" ? v.toLocaleString("pt-BR",{maximumFractionDigits:2})+"%" : formatarBRL(v)}</Sigilo>;
}

function Arquivos({baixar,bloqueado,titulo}:{baixar:(f:Formato)=>void;bloqueado:boolean;titulo:string}) {
  return <>{(["pdf","xlsx"] as const).map(f=>{
    const nome = f==="pdf" ? "PDF" : "Excel";
    return <button key={f} type="button" aria-label={"Baixar "+titulo+" em "+nome}
      disabled={bloqueado} className={btnSecundario} onClick={()=>baixar(f)}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke={f==="pdf"?"#a43d32":"#16705c"} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 1v9m-3-3 3 3 3-3M2 10v4h12v-4"/>
      </svg>{nome}
    </button>;
  })}</>;
}

function Previa({rel,fechar,acoes,erro}:{rel:Relatorio;fechar:()=>void;acoes:React.ReactNode;erro:string}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pagina,ir] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const tamanho = 30;
  useEffect(()=>{
    const d=dialog.current;
    const anterior=document.body.style.overflow;
    document.body.style.overflow="hidden";
    d?.showModal();
    return ()=>{ d?.close(); document.body.style.overflow=anterior; };
  },[]);
  const mudar = (n:number) => {ir(n);area.current?.scrollTo(0,0);};
  return <dialog ref={dialog} className="janela-financeira" style={{width:"min(1400px, 96vw)"}} aria-labelledby="previa-titulo"
    onCancel={e=>{e.preventDefault();fechar();}}>
    <div className="janela-financeira-cabecalho flex-wrap">
      <div>
        <h2 id="previa-titulo" className="text-lg font-bold">{rel.titulo}</h2>
        <p className="mt-1 text-xs font-semibold text-oliva-escura">{rel.periodo}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2"><BotaoSigilo/>{acoes}<button className={btnSecundario} onClick={fechar}>Fechar ×</button></div>
    </div>
    <div ref={area} className="janela-financeira-conteudo">
      {erro && <p role="alert" className="mb-3 text-sm text-red-800">{erro}</p>}
      <div className="flex flex-wrap gap-3">{rel.resumo.map((r,i)=>
        <div key={i} className="flex-[1_1_145px] rounded-xl border border-contorno bg-carta p-3">
          <p className="text-xs font-medium text-tinta-suave">{r.rotulo}</p>
          <div className="mt-1 text-base font-bold tabular-nums">{valor(r.valor,r.tipo)}</div>
        </div>)}</div>
      <p className="my-3 text-xs leading-relaxed text-tinta-suave">{rel.filtros}</p>
      {rel.linhas.length===0 ? <Card className="p-5 text-sm">Nenhum registro para esta seleção.</Card> :
        <div className="overflow-x-auto rounded-xl border border-contorno bg-carta" role="region" aria-label="Registros do relatório" tabIndex={0}>
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-[#e7f2ef]"><tr>{rel.colunas.map((c,i)=><th key={i}
              className={"whitespace-nowrap p-3 "+(!["texto","data"].includes(c.tipo)?"text-right":"")}>{c.titulo}</th>)}</tr></thead>
            <tbody>{rel.linhas.slice(pagina*tamanho,(pagina+1)*tamanho).map((l,i)=>
              <tr key={i} className={"border-t border-contorno align-top "+(l.contabiliza?"even:bg-papel/60":"bg-amber-50")}>
                {l.celulas.map((v,k)=><td key={k} className={"p-3 "+(rel.colunas[k].tipo==="texto"?"min-w-28 break-words":
                  rel.colunas[k].tipo==="data"?"whitespace-nowrap":"whitespace-nowrap text-right")}>{valor(v,rel.colunas[k].tipo)}</td>)}
              </tr>)}</tbody>
          </table>
        </div>}
    </div>
    <footer className="janela-financeira-rodape flex flex-wrap items-center justify-between gap-2 text-xs">
      <span>{rel.linhas.length.toLocaleString("pt-BR")} registros · Consulta em {rel.emitidoEm}</span>
      {rel.linhas.length>tamanho && <div className="flex items-center gap-2">
        <button className={btnSecundario} disabled={!pagina} onClick={()=>mudar(pagina-1)}>Anterior</button>
        {pagina+1} de {Math.ceil(rel.linhas.length/tamanho)}
        <button className={btnSecundario} disabled={(pagina+1)*tamanho>=rel.linhas.length} onClick={()=>mudar(pagina+1)}>Próxima</button>
      </div>}
    </footer>
  </dialog>;
}

function Seletor({tipo,escolha,mudar,mes}:{tipo:"empresas"|"contas";escolha:string;mudar:(id:string)=>void;mes:string}) {
  const [lista,definir] = useState<Escolha[]|null>(null);
  const [erro,avisar] = useState(false);
  const [tentativa,repetir] = useState(0);
  const conta = tipo==="contas";
  useEffect(()=>{
    const ac = new AbortController();
    fetch(base+new URLSearchParams({tipo,formato:"opcoes",mes}),{signal:ac.signal})
      .then(async r=>{if(!r.ok) throw Error(); const opcoes=await r.json();if(!ac.signal.aborted)definir(opcoes);})
      .catch(()=>{if(!ac.signal.aborted)avisar(true);});
    return ()=>ac.abort();
  },[tipo,mes,tentativa]);
  if(erro) return <button className={btnSecundario} onClick={()=>{avisar(false);repetir(tentativa+1);}}>Tentar carregar {tipo} novamente</button>;
  return <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold">
    {conta?"Conta bancária":"Empresa do livro"}
    <select value={escolha} className={inputBase+" max-w-full min-w-0"} onChange={e=>mudar(e.target.value)}>
      {conta?<option value="todas">Todas as contas</option>:
        <option value="">{!lista?"Buscando empresas…":lista.length?"Escolha o CNPJ":"Nenhuma empresa disponível"}</option>}
      {lista?.filter(o=>o.id!=="todas").map(o=><option key={o.id} value={o.id}>{o.nome}</option>)}
    </select>
  </label>;
}

export function CentralRelatorios({modelos,exportar,hoje,inicio,atalhos,mesInicial}:Props) {
  const [datas,alterar] = useState(inicio);
  const [busca,buscar] = useState("");
  const [grupo,selecionar] = useState("");
  const [empresa,selecionarEmpresa] = useState("");
  const [conta,selecionarConta] = useState("todas");
  const [mesLivro,selecionarMes] = useState(inicio.ate.slice(0,7));
  const [ocupado,aguardar] = useState("");
  const [erro,avisar] = useState({id:"",mensagem:""});
  const [previa,abrir] = useState<{rel:Relatorio;pedido:Pedido}|null>(null);
  const mes = hoje.slice(0,7);
  const anterior = new Date(Date.parse(mes+"-01")-86400000).toISOString().slice(0,7);
  const atalhosPeriodo = [
    {titulo:"Este mês",...diasDoMes(mes)}, {titulo:"Mês anterior",...diasDoMes(anterior)},
    {titulo:"Este ano",de:hoje.slice(0,4)+"-01-01",ate:hoje},
  ];
  const termos = limpar(busca).trim().split(/\s+/);
  const encontrados = modelos.filter(m=>termos.every(t=>limpar([m.titulo,m.descricao,m.grupo].join(" ")).includes(t)));
  const grupos = [...new Set(modelos.map(m=>m.grupo))].sort((a,b)=>Number(b==="Financeiro")-Number(a==="Financeiro"));
  const visiveis = encontrados.filter(m=>!grupo || m.grupo===grupo);
  const original = mesInicial && mesValido(mesInicial) && datas.de===diasDoMes(mesInicial).de && datas.ate===diasDoMes(mesInicial).ate;
  const mudarPeriodo = ({de,ate}:Intervalo)=>{alterar({de,ate});avisar({id:"",mensagem:""});if(ate)selecionarMes(ate.slice(0,7));};
  const pedido = (modelo:Modelo):Pedido=>{
    const q = new URLSearchParams({tipo:modelo.id});
    if(modelo.grupo==="Contabilidade"){
      q.set("empresa",empresa);q.set("mes",mesLivro);
    } else if(modelo.modo!=="atual") {
      q.set("de",datas.de);q.set("ate",datas.ate);
      if(modelo.grupo==="Caixa") q.set("conta",conta);
    }
    return {modelo,query:q.toString()};
  };
  async function solicitar(p:Pedido,formato:Formato) {
    if(ocupado) return;
    aguardar(p.modelo.id);
    avisar({id:"",mensagem:""});
    try {
      const res = await fetch(base+p.query+"&formato="+formato,{cache:"no-store"});
      if(!res.ok) {
        const msg=await res.json().catch(()=>null);
        throw Error(msg?.erro || "Não foi possível gerar o relatório.");
      }
      if(res.redirected || res.headers.get("Content-Type")?.includes("text/html")) throw Error("A sessão expirou. Entre no Brisa novamente.");
      if(formato==="previa") return abrir({rel:await res.json(),pedido:p});
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href=url;
      link.download=res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || "brisa-"+p.modelo.id+"."+formato;
      document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch(e) {
      avisar({id:p.modelo.id,mensagem:e instanceof Error && !(e instanceof TypeError)?e.message:"A conexão falhou. Tente novamente."});
    } finally {aguardar("");}
  }
  const acoes = (p:Pedido,restrito=false)=>exportar && <Arquivos titulo={p.modelo.titulo}
    bloqueado={!!ocupado||restrito} baixar={f=>solicitar(p,f)}/>;
  const atalho = atalhos.length>0 && <details className="mt-4 text-xs text-oliva-escura">
    <summary className="cursor-pointer font-semibold">Abrir telas de trabalho</summary>
    <div className="mt-3 flex flex-wrap gap-4">{atalhos.map(s=><Link key={s.destino} className="underline underline-offset-4"
      prefetch={false} href={hrefFinanceiroPeriodo(s.href,original?{mes:mesInicial}:datas,s.filtros)}>{s.destino} →</Link>)}</div>
  </details>;
  if(!modelos.length) return <Card className="p-4">{atalho}</Card>;
  return <>
    <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
      <label className="min-w-0 flex-[2_1_245px] text-xs font-semibold">Buscar relatório
        <input className={inputBase+" mt-1.5 w-full"} type="search" placeholder="Ex. aluguel, inadimplência, caixa, reajustes" value={busca}
          onChange={e=>{buscar(e.target.value);selecionar("");}}/>
      </label>
      {(["de","ate"] as const).map(k=><label key={k} className="min-w-0 flex-[1_1_132px] text-xs font-semibold">
        {k==="de"?"Data inicial":"Data final"}
        <input type="date" className={inputBase+" mt-1.5 w-full min-w-0"} value={datas[k]} onChange={e=>mudarPeriodo({...datas,[k]:e.target.value})}/>
      </label>)}
      <div className="flex flex-wrap gap-1.5 pb-0.5">{atalhosPeriodo.map(a=>
        <button key={a.titulo} type="button" aria-pressed={datas.de===a.de&&datas.ate===a.ate}
          className="min-h-9 rounded-lg border border-contorno px-2.5 text-xs font-semibold text-oliva-escura hover:bg-papel aria-pressed:border-oliva aria-pressed:bg-[#e6f2ee]"
          onClick={()=>mudarPeriodo(a)}>{a.titulo}</button>)}</div>
    </Card>
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[202px_minmax(0,1fr)]">
      <Card className="min-w-0 p-2 lg:sticky lg:top-20">
        <nav aria-label="Áreas dos relatórios" className="flex gap-1 overflow-x-auto lg:flex-col">
          {["",...grupos].map(g=><button type="button" key={g} aria-pressed={grupo===g} onClick={()=>selecionar(g)}
            className="flex min-h-10 shrink-0 items-center justify-between gap-3 whitespace-nowrap rounded-lg px-3 text-left text-[13px] font-semibold hover:bg-papel aria-pressed:bg-[#133637] aria-pressed:text-white">
            {g||"Todos"}<span className="text-[11px] font-medium tabular-nums opacity-75">{g?encontrados.filter(m=>m.grupo===g).length:encontrados.length}</span>
          </button>)}
        </nav>
      </Card>
      <div className="min-w-0 space-y-4">
        {!visiveis.length && <Card className="p-5 text-sm">Nenhum relatório encontrado. <button className="font-semibold underline" onClick={()=>{buscar("");selecionar("");}}>Limpar busca</button></Card>}
        {grupos.filter(g=>visiveis.some(m=>m.grupo===g)).map(g=>
          <Card key={g} className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-xl border-b border-contorno bg-[#f7faf9] px-4 py-3">
              <h2 className="text-base font-bold tracking-tight">{g}</h2>
              {g==="Caixa" && <Seletor tipo="contas" escolha={conta} mudar={selecionarConta} mes={mes}/>}
              {g==="Contabilidade" && <div className="flex max-w-full flex-wrap items-center gap-3">
                <Seletor tipo="empresas" escolha={empresa} mudar={selecionarEmpresa} mes={mes}/>
                <label className="text-xs font-semibold">Competência <input type="month" className={inputBase+" max-w-full"} value={mesLivro} onChange={e=>selecionarMes(e.target.value)}/></label>
              </div>}
            </div>
            <div className="divide-y divide-contorno">{visiveis.filter(m=>m.grupo===g).map(m=>{
              const bloqueio = g==="Contabilidade" && (!empresa || !mesLivro);
              return <div key={m.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-[#f9fbfb]">
                <div className="min-w-0 flex-[1_1_260px]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h3 className="text-sm font-bold">{m.titulo}</h3>
                    <span className="rounded-md bg-[#ebf2f1] px-2 py-1 text-[10px] font-medium text-[#395e59]">{g==="Contabilidade"?"Por CNPJ":rotulos[m.modo]}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-tinta-suave">{m.descricao}</p>
                  {erro.id===m.id && <p role="alert" className="mt-2 text-xs text-red-800">{erro.mensagem}</p>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={btnPrimario} disabled={!!ocupado||bloqueio} aria-label={"Visualizar "+m.titulo}
                    onClick={()=>solicitar(pedido(m),"previa")}>{ocupado===m.id?"Gerando…":"Visualizar"}</button>
                  {acoes(pedido(m),bloqueio)}
                </div>
              </div>;
            })}</div>
          </Card>)}
        {atalho}
      </div>
    </div>
    {previa && <Previa rel={previa.rel} fechar={()=>abrir(null)} erro={erro.mensagem} acoes={acoes(previa.pedido)}/>}
  </>;
}
