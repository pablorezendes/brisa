"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useValoresVisiveis } from "@/components/botao-sigilo";
import { Card, Dinheiro, Sigilo, btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import { lerPercentual, percentual } from "@/lib/comissoes/percentual";
import type { AlteracaoTaxa, PainelRegras } from "@/lib/comissoes/regras";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import { gravarTaxas } from "./actions";

export function EditorComissoes({ painel, children }: { painel: PainelRegras; children: ReactNode }) {
  const { mes, linhas, fechado, padrao } = painel;
  const [edicoes, setEdicoes] = useState<Record<string, string | null>>({});
  const [lote, setLote] = useState("");
  const [mesSelecionado, setMesSelecionado] = useState(mes);
  const [aviso, setAviso] = useState<{ erro?: string; ok?: string }>({});
  const [salvando, transicao] = useTransition();
  const visivel = useValoresVisiveis();
  const mudouMes = mesSelecionado !== mes;
  const bloqueado = fechado || salvando || !visivel || mudouMes;
  const mudancas: AlteracaoTaxa[] = [];
  const itens = linhas.map(l => {
    const texto = edicoes[l.id] === undefined ? (l.propria ? percentual(l.taxaBps) : null) : edicoes[l.id];
    const taxa = texto === null ? padrao : lerPercentual(texto);
    const alterado = taxa !== l.taxaBps || (texto !== null) !== l.propria;
    if (alterado) mudancas.push({ id: l.id, percentual: texto });
    return { ...l, texto, taxa, alterado };
  });
  const invalido = itens.some(i => i.taxa === undefined);
  const alterado = mudancas.length > 0;

  function editar(id: string, valor: string | null) {
    setEdicoes(anterior => ({ ...anterior, [id]: valor }));
    setAviso({});
  }

  function prepararLote() {
    if (lerPercentual(lote) === undefined) return;
    setEdicoes(Object.fromEntries(linhas.map(l => [l.id, lote])));
    setAviso({});
  }

  function limpar() {
    setEdicoes({});
    setLote("");
    setAviso({});
  }

  function salvar() {
    if (!alterado || invalido || bloqueado) return;
    transicao(async () => {
      try {
        const resultado = await gravarTaxas(mes, painel.versao, mudancas);
        if (resultado.erro) return setAviso({ erro: resultado.erro });
        limpar();
        setAviso({ ok: "Regras salvas para os novos aluguéis a partir de " + formatarCompetencia(mes) + "." });
      } catch {
        setAviso({ erro: "Não foi possível confirmar a gravação. Atualize a tela e confira os percentuais." });
      }
    });
  }

  return <div className="space-y-4">
    <Card className="flex flex-wrap items-end justify-between gap-4 p-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
        if (alterado && !window.confirm("Trocar o mês e descartar as alterações ainda não salvas?")) e.preventDefault();
      }}>
        <input type="hidden" name="configurar" value="1" />
        <label className="text-xs font-semibold">Início da vigência
          <input type="month" required name="mes" min="1900-01" max="2100-12" disabled={salvando} value={mesSelecionado}
            onChange={e => setMesSelecionado(e.target.value)} className={inputBase + " mt-1 block"} />
        </label>
        <button className={mudouMes ? btnPrimario : btnSecundario} disabled={salvando}>Consultar mês</button>
      </form>
      {mudouMes ? <p role="status" className="text-sm font-semibold text-oliva">Clique em “Consultar mês” para carregar a nova vigência.</p>
        : alterado ? <p className="text-xs text-tinta-suave">Salve ou descarte as alterações para exportar as taxas.</p> : children}
    </Card>
    <Card>
      <div className="space-y-2 border-b border-contorno p-5">
        <h2 className="font-semibold">Taxas de {formatarCompetencia(mes)} · {linhas.length} empreendimentos ativos</h2>
        <p className="max-w-4xl text-sm leading-relaxed text-tinta-suave">
          A taxa padrão deste mês é <strong><Sigilo>{percentual(padrao)}%</Sigilo></strong>. Para isentar, digite 0.
          Use “Voltar ao padrão” para encerrar uma taxa própria. Cada alteração vale até a próxima vigência e preserva os títulos já criados.
        </p>
        {fechado ? <p className="text-sm font-semibold">Competência fechada. Selecione um mês aberto para editar.</p>
          : !visivel && <p className="text-sm font-semibold text-oliva">Clique em “Ver valores” no topo para editar os percentuais.</p>}
      </div>
      {linhas.length > 0 && !fechado && <div className="flex flex-wrap items-center gap-3 border-b border-contorno bg-fundo p-4">
        <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">Mesma taxa para todos (%)
          <input inputMode="decimal" disabled={bloqueado} value={visivel ? lote : ""} placeholder={visivel ? "Ex. 8,50" : "••••"}
            className={inputBase + " w-28"} onChange={e => setLote(e.target.value)} aria-invalid={Boolean(lote) && lerPercentual(lote) === undefined} />
        </label>
        <button type="button" disabled={bloqueado || lerPercentual(lote) === undefined} onClick={prepararLote} className={btnSecundario}>Preencher todos</button>
        <span className="text-xs text-tinta-suave">{lote && lerPercentual(lote) === undefined
          ? "Use 0 a 100 com até duas casas decimais." : "Você pode ajustar cada linha antes de salvar."}</span>
      </div>}
      <div className="hidden grid-cols-[2fr_1fr_1.15fr_1fr] gap-3 border-b border-contorno px-5 py-3 text-[11px] font-semibold uppercase tracking-wide text-tinta-suave lg:grid">
        <span>Empreendimento</span><span>Taxa salva</span><span>Taxa a aplicar</span><span>Por R$ 1.000 de base</span>
      </div>
      {itens.map(item => <div key={item.id} className={"grid grid-cols-2 items-center gap-3 border-b border-contorno px-5 py-3 text-sm last:border-0 lg:grid-cols-[2fr_1fr_1.15fr_1fr] " + (item.alterado ? "bg-oliva/5" : "")}>
        <div className="min-w-0">
          <p className="break-words font-semibold">{item.nome}</p>
          {item.proxima && <p className="text-xs text-tinta-suave">Próxima regra em {formatarCompetencia(item.proxima)}</p>}
          {item.alterado && <p className="text-xs font-semibold text-oliva">Alteração pendente</p>}
        </div>
        <div><span className="lg:hidden">Salva · </span><Sigilo>{percentual(item.taxaBps)}%</Sigilo>
          <p className="text-xs text-tinta-suave">{item.propria ? "Própria" : "Padrão"}{item.vigencia && " desde " + formatarCompetencia(item.vigencia)}</p>
        </div>
        <div>
          <label className="flex items-center gap-2">
            <span className="sr-only">Taxa a aplicar em {item.nome}</span>
            <input disabled={bloqueado} className={inputBase + " w-24 min-w-0"} inputMode="decimal"
              value={visivel ? item.texto ?? "" : ""} placeholder={visivel ? percentual(padrao) : "••••"}
              aria-invalid={item.taxa === undefined} onChange={e => editar(item.id, e.target.value)} />
            %
          </label>
          {item.taxa === undefined && <p className="mt-1 text-xs text-erro">Use 0 a 100 com até duas casas decimais.</p>}
          {item.texto === null ? <span className="text-xs text-tinta-suave">Usa o padrão</span>
            : !fechado && <button type="button" disabled={bloqueado} className="mt-1 text-left text-xs font-semibold text-oliva underline"
              aria-label={"Voltar ao padrão em " + item.nome} onClick={() => editar(item.id, null)}>Voltar ao padrão</button>}
        </div>
        <div>
          <p className="text-xs text-tinta-suave lg:hidden">Por R$ 1.000 de base</p>
          {item.taxa === undefined ? "—" : <Sigilo><Dinheiro centavos={item.taxa * 10} destaque /></Sigilo>}
        </div>
      </div>)}
      {!linhas.length && <p className="p-5 text-sm">Não há empreendimentos ativos para configurar.</p>}
      {!fechado && linhas.length > 0 && <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-contorno bg-carta p-4 shadow-sm">
        <div aria-live="polite" className="text-sm font-semibold">
          {aviso.erro ? <span role="alert" className="text-erro">{aviso.erro}</span> :
            aviso.ok ?? (alterado ? mudancas.length + (mudancas.length === 1 ? " alteração" : " alterações") + " a partir de " + formatarCompetencia(mes) : "Nenhuma alteração pendente")}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!alterado || salvando} onClick={limpar} className={btnSecundario}>Descartar</button>
          <button type="button" disabled={!alterado || invalido || bloqueado} onClick={salvar} className={btnPrimario}>{salvando ? "Salvando…" : "Salvar alterações"}</button>
        </div>
      </div>}
    </Card>
  </div>;
}
