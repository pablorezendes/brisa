"use client";
import { useRef, useState } from "react";
import { btnPrimario, btnSecundario } from "@/components/ui";
import { NOME_MES_ABREV } from "@/lib/dominio/normalizacao";
import { mesValido } from "@/lib/relatorios/fluxo";

export function BaixarRelatorio({ consulta, desabilitado = false }: { consulta: string; desabilitado?: boolean }) {
  const [gerando, setGerando] = useState("");
  const [erro, setErro] = useState("");
  async function baixar(formato: "pdf" | "xlsx") {
    setErro("");
    setGerando(formato);
    try {
      const res = await fetch("/api/relatorios/financeiro?" + consulta + "&formato=" + formato, { cache: "no-store" });
      if (res.redirected) return setErro("Entre novamente no Brisa para exportar.");
      if (!res.ok) {
        const r = await res.json().catch(() => null);
        return setErro(r?.erro || "Não foi possível gerar o relatório. Tente novamente.");
      }
      const nome = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1];
      if (!nome) return setErro("A sessão expirou. Entre novamente no Brisa.");
      const link = document.createElement("a");
      const url = URL.createObjectURL(await res.blob());
      link.href = url;
      link.download = nome;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setErro("O download foi interrompido. Confira a conexão e tente novamente.");
    } finally {
      setGerando("");
    }
  }
  return <div className="flex flex-wrap items-center gap-2" aria-busy={!!gerando}>
    {(["pdf", "xlsx"] as const).map(formato => <button type="button" key={formato}
      className={formato === "pdf" ? btnPrimario : btnSecundario}
      disabled={!!gerando || desabilitado} onClick={() => baixar(formato)}>
      {gerando === formato ? "Gerando…" : formato === "pdf" ? "Baixar PDF" : "Baixar Excel"}
    </button>)}
    {erro && <p role="alert" className="max-w-sm text-xs text-erro">{erro}</p>}
  </div>;
}

type Props = { tipo: "pagar" | "receber"; disponiveis: string[]; mes: string; filtros: string };
export function ExportarContas({ tipo, disponiveis, mes, filtros }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [todas, setTodas] = useState(!mesValido(mes));
  const [escolha, setEscolha] = useState(mesValido(mes) ? [mes] : []);
  const [manter, setManter] = useState(true);
  const meses = [...new Set([mes, ...disponiveis].filter(mesValido))].sort().reverse();
  const anos = [...new Set(meses.map(c => c.slice(0,4)))];
  const query = new URLSearchParams(manter ? filtros : "");
  query.set("tipo", tipo);
  if (todas) query.set("todas", "1");
  else escolha.forEach(c => query.append("mes", c));
  function alternar(c: string) {
    setEscolha(prev => todas ? [c] : prev.includes(c) ? prev.filter(m => m !== c) : [...prev,c]);
    setTodas(false);
  }
  return <>
    <button type="button" className={btnSecundario} onClick={() => dialogo.current?.showModal()}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" /></svg>
      Exportar
    </button>
    <dialog ref={dialogo} aria-labelledby="exportar-contas-titulo" className="m-auto w-[min(94vw,580px)] rounded-2xl bg-carta p-0 text-tinta shadow-xl backdrop:bg-[#092329]/55">
      <div className="flex max-h-[88dvh] flex-col text-left">
        <header className="flex items-start justify-between gap-3 border-b border-contorno p-5">
          <div><h2 className="text-lg font-bold" id="exportar-contas-titulo">Exportar contas a {tipo}</h2>
            <p className="mt-1 text-sm text-tinta-suave">Selecione as competências. O arquivo inclui todas as páginas.</p></div>
          <button className={btnSecundario} type="button" onClick={() => dialogo.current?.close()}>Fechar</button>
        </header>
        <div className="min-h-0 overflow-y-auto p-5 text-sm">
          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 font-semibold"><input type="checkbox" className="accent-oliva" checked={todas} onChange={() => {setTodas(!todas); setEscolha([]);}} />Todas as competências</label>
            <button className="text-xs font-semibold text-oliva-escura underline" type="button" onClick={() => { setTodas(false); setEscolha([]); }}>Limpar seleção</button>
          </div>
          {anos.map(ano => <fieldset key={ano} className="mt-4">
            <legend className="mb-1.5 font-bold">{ano}</legend>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
              {NOME_MES_ABREV.slice(1).map((nome,i) => {
                const c = ano + "-" + String(i+1).padStart(2,"0");
                const disponivel = meses.includes(c);
                const ativo = disponivel && (todas || escolha.includes(c));
                return <button type="button" key={c} aria-label={nome + " de " + ano} aria-pressed={ativo}
                  onClick={() => alternar(c)} disabled={!disponivel}
                  className={"rounded-lg border py-2 text-xs font-semibold disabled:opacity-30 " + (ativo
                    ? "border-oliva bg-oliva text-white" : "border-contorno enabled:hover:bg-slate-50")}>{nome}</button>;
              })}
            </div>
          </fieldset>)}
          {filtros && <label className="mt-5 flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-xs">
            <input type="checkbox" className="accent-oliva" checked={manter} onChange={() => setManter(!manter)} />
            Manter os demais filtros da lista, como busca, situação e vencimento.
          </label>}
          <p className="mt-4 text-xs text-tinta-suave">O arquivo mostra os valores mesmo quando estão ocultos na tela.</p>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-contorno p-5">
          <span aria-live="polite" className="text-sm font-semibold">{todas ? "Todas as competências" : escolha.length === 1 ? "1 mês selecionado" : escolha.length + " meses selecionados"}</span>
          <BaixarRelatorio consulta={query.toString()} desabilitado={!todas && !escolha.length} />
        </footer>
      </div>
    </dialog>
  </>;
}
