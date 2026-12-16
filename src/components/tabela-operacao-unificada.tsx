"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Dinheiro, Sigilo, btnPrimario, btnSecundario } from "@/components/ui";
import { EstadoUnificado, OrigensUnificadas, registroConferido } from "@/components/unificacao-visual";
import { ROTULOS_DOMINIO, type DominioUnificacao, type EstadoUnificacao } from "@/lib/unificacao/tipos";
import type { OrigemDados } from "@/lib/unificacao/origens";
import type { DominioExclusaoTitulos } from "@/lib/governanca/exclusao-titulos-lote-tipos";
import { ExclusaoTitulosModal } from "@/components/exclusao-titulos-modal";
import { alternarSelecao, chavesExcluiveisNaPagina, selecaoVisivel } from "@/components/selecao-exclusao-lote";
import { RateioDespesaBotao } from "@/components/rateio-despesa-botao";
import { RevisaoRecebimentoBotao } from "@/components/revisao-recebimento-botao";
import { ConferenciaTitulosModal } from "@/components/conferencia-titulos-modal";
import { chavesConferenciaNaPagina } from "@/components/selecao-conferencia-lote";
import type { DominioConferenciaLote } from "@/lib/unificacao/tipos-conferencia-lote";

/** DTO exclusivo da tabela. Não aceitar LinhaUnificada nem espalhar registros do DAL. */
export type LinhaTabelaOperacao = {
  chave: string;
  dominio: DominioUnificacao;
  titulo: string;
  descricao: string;
  origens: OrigemDados[];
  papeis: string[];
  estado: EstadoUnificacao;
  vencido?: boolean;
  ocultarDetalhe?: boolean;
  conferidoManualmente?: boolean;
  conferidoPorRegra?: boolean;
  conferidoNaOrigem?: boolean;
  cancelado?: boolean;
  informativo?: boolean;
  contabiliza: boolean;
  aviso: string | null;
  impacto: string;
  data: string;
  competencia: string | null;
  valor: number | null;
  pago: number | null;
  aberto: number | null;
  natureza: string | null;
  hrefDetalhe: string;
  hrefCadastro: string | null;
  exclusao: { href: string; rotulo: string } | null;
  rateio?: { pagar?: boolean; id?: string; origemChave?: string };
  revisaoRecebimento?: boolean;
  hrefBaixaRecebimento?: string;
  hrefPagamento?: string;
};

type PropriedadesTabela = {
  itens: LinhaTabelaOperacao[];
  financeiro: boolean;
  exibirDominio: boolean;
  exibirValor: boolean;
  contextual: boolean;
  exclusaoLote?: { dominio: DominioExclusaoTitulos; contexto: string };
  conferenciaLote?: { dominio: DominioConferenciaLote; contexto: string };
};

/** A autorização e a projeção mínima acontecem antes, no Server Component. */
export function TabelaOperacaoUnificada(props: PropriedadesTabela) {
  const lote = props.conferenciaLote ?? props.exclusaoLote;
  if (lote && props.financeiro && props.contextual && !props.exibirDominio) {
    return <TabelaComSelecao key={lote.contexto} {...props} />;
  }
  return conteudoTabela(props);
}

function TabelaComSelecao(props: PropriedadesTabela) {
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [solicitacao, setSolicitacao] = useState<string[] | null>(null);
  const [conferencia, setConferencia] = useState<string[] | null>(null);
  const [mensagem, setMensagem] = useState<{ texto: string; exclusao: boolean } | null>(null);
  const avisoConclusao = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (mensagem) avisoConclusao.current?.focus({ preventScroll: true }); }, [mensagem]);
  const excluiveis = props.exclusaoLote ? chavesExcluiveisNaPagina(props.itens, props.exclusaoLote.dominio) : [];
  const conferiveis = props.conferenciaLote ? chavesConferenciaNaPagina(props.itens, props.conferenciaLote.dominio) : [];
  const permitidas = [...new Set([...excluiveis, ...conferiveis])];
  const atuais = selecaoVisivel(selecionados, permitidas);
  const exclusaoAtual = selecaoVisivel(atuais, excluiveis);
  const conferenciaAtual = selecaoVisivel(atuais, conferiveis);
  const todos = permitidas.length > 0 && atuais.length === permitidas.length;
  const ocupado = Boolean(solicitacao || conferencia);
  const abrir = (chaves: string[]) => { setMensagem(null); setSolicitacao(selecaoVisivel(chaves, excluiveis)); };
  const controle = {
    selecionados: atuais,
    permitidas,
    excluiveis,
    todos,
    ocupado,
    alternar: (chave: string) => setSelecionados(atuais => alternarSelecao(atuais, chave, permitidas)),
    alternarTodos: () => setSelecionados(todos ? [] : permitidas),
    excluir: (chave: string) => abrir([chave]),
  };
  return <>
    <div hidden={!atuais.length} className={atuais.length ? "flex flex-wrap items-center justify-between gap-3 border-b border-contorno bg-slate-50/70 px-4 py-3" : "hidden"}>
      <div className="min-w-0"><p className="text-sm font-semibold" role="status" aria-live="polite">{`${atuais.length} registro(s) selecionado(s)`}</p><p className="mt-1 text-[11px] text-tinta-suave">Seleção somente desta página. Ao trocar filtros ou página, a seleção é limpa.</p></div>
      <div className="flex min-w-0 flex-wrap gap-2">
        <button type="button" className={btnSecundario} disabled={!atuais.length || ocupado} onClick={() => setSelecionados([])}>Limpar seleção</button>
        {props.conferenciaLote && <button type="button" className={`${btnPrimario} whitespace-normal text-center`} disabled={!conferenciaAtual.length || ocupado} onClick={() => { setMensagem(null); setConferencia(conferenciaAtual); }} aria-haspopup="dialog">Marcar selecionados como conferidos{conferenciaAtual.length ? ` (${conferenciaAtual.length})` : ""}</button>}
        {props.exclusaoLote && <button type="button" disabled={!exclusaoAtual.length || ocupado} onClick={() => abrir(exclusaoAtual)} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45">Excluir selecionados{exclusaoAtual.length ? ` (${exclusaoAtual.length})` : ""}</button>}
      </div>
    </div>
    {mensagem && <p ref={avisoConclusao} tabIndex={-1} role="status" className="border-b border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{mensagem.texto}{mensagem.exclusao && <> <Link prefetch={false} href="/cadastros/governanca?modo=lixeira" className="font-semibold underline underline-offset-2">Ver lixeira</Link></>}</p>}
    {conteudoTabela(props, controle)}
    {solicitacao?.length && props.exclusaoLote ? <ExclusaoTitulosModal dominio={props.exclusaoLote.dominio} chaves={solicitacao} aoFechar={() => setSolicitacao(null)} aoConcluir={resultado => {
      setSelecionados([]); setSolicitacao(null); setMensagem({ texto: resultado.mensagem, exclusao: true });
    }} /> : null}
    {conferencia?.length && props.conferenciaLote ? <ConferenciaTitulosModal dominio={props.conferenciaLote.dominio} chaves={conferencia} aoFechar={() => setConferencia(null)} aoConcluir={resultado => {
      setSelecionados([]); setConferencia(null); setMensagem({ texto: resultado.mensagem, exclusao: false });
    }} /> : null}
  </>;
}

type ControleSelecao = { selecionados: string[]; permitidas: string[]; excluiveis: string[]; todos: boolean; ocupado: boolean; alternar: (chave: string) => void; alternarTodos: () => void; excluir: (chave: string) => void };

function conteudoTabela({ itens, financeiro, exibirDominio, exibirValor, contextual }: PropriedadesTabela, selecao?: ControleSelecao) {
  // O GET da própria lista reabre a janela com todos os filtros preservados.
  const LinkRegistro = Link;
  const propsLinkRegistro = { prefetch: false as const, scroll: !contextual };
  const rotuloPago = exibirDominio || !itens.length ? "Pago / recebido" : itens.every(item => item.dominio === "RECEBER") ? "Recebido" : "Pago";
  return <div className="tabela-scroll overflow-x-auto" role="region" aria-label="Lista de registros" tabIndex={0}>
    <table className={`tabela tabela--acoes${!exibirDominio ? " tabela-operacional" : ""}${financeiro && !exibirDominio ? " tabela-financeira" : ""}`}>
      <thead><tr>
        <th>{selecao ? <label className="flex items-center gap-3"><input type="checkbox" checked={selecao.todos} disabled={!selecao.permitidas.length || selecao.ocupado} ref={elemento => { if (elemento) elemento.indeterminate = !!selecao.selecionados.length && !selecao.todos; }} onChange={selecao.alternarTodos} aria-label="Selecionar todos os registros desta página" className="h-4 w-4 shrink-0 accent-oliva" /><span>Registro</span></label> : "Registro"}</th>
        {exibirDominio ? <th>Tipo</th> : null}
        <th>Situação</th><th>{financeiro ? "Vencimento" : "Data"}</th>
        {financeiro ? <><th className="tabela-valor-separado text-right!">Devido</th><th className="tabela-valor-separado text-right!">{rotuloPago}</th><th className="tabela-valor-separado text-right!">Em aberto</th>{!exibirDominio ? <th className="tabela-valores-agrupados text-right!">Valores</th> : null}</> : exibirValor ? <th className="text-right!">Valor</th> : null}
        <th className="text-right!">Ações</th>
      </tr></thead>
      <tbody>{itens.map(item => <tr key={item.chave} className={selecao?.selecionados.includes(item.chave) ? "bg-oliva/5" : undefined}>
        <td className="max-w-[360px] whitespace-normal!">
          <div className="flex items-start gap-3">
          {selecao ? <input type="checkbox" checked={selecao.selecionados.includes(item.chave)} disabled={!selecao.permitidas.includes(item.chave) || selecao.ocupado} onChange={() => selecao.alternar(item.chave)} aria-label={`Selecionar ${item.titulo}`} className="mt-1 h-4 w-4 shrink-0 accent-oliva" /> : null}
          <div className="min-w-0">
          {item.ocultarDetalhe ? <span className="font-semibold">{item.titulo}</span> : <LinkRegistro {...propsLinkRegistro} href={item.hrefDetalhe} className="font-semibold text-oliva-escura hover:underline">{item.titulo}</LinkRegistro>}
          <p className="my-1 text-[11px] text-tinta-suave">{item.descricao}</p>
          <OrigensUnificadas origens={item.origens} />
          {item.papeis.length ? <p className="mt-1 text-[10px] text-tinta-suave">{item.papeis.join(" · ")}</p> : null}
          </div></div>
        </td>
        {exibirDominio ? <td>{ROTULOS_DOMINIO[item.dominio]}</td> : null}
        <td className="max-w-[250px] whitespace-normal!">
          {item.dominio === "MOVIMENTO" && item.estado === "ATIVO" && item.contabiliza && !item.cancelado && (item.natureza === "ENTRADA" || item.natureza === "SAIDA")
            ? <span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${item.natureza === "ENTRADA" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}>{item.natureza === "ENTRADA" ? "↙ Entrada" : "↗ Saída"}</span>
            : <EstadoUnificado item={item} />}
          {(item.aviso || item.estado !== "ATIVO") && <details className="mt-2 text-xs text-tinta-suave">
            <summary className="cursor-pointer text-[11px] font-medium text-oliva-escura">Entenda a situação</summary>
            {item.aviso ? <p className="mt-2 text-[11px]">{item.aviso}</p> : null}
            <p className="mt-2 leading-relaxed">{item.impacto}</p>
          </details>}
        </td>
        <td className="data-registro text-xs text-tinta-suave"><span className="rotulo-data">{financeiro ? "Vencimento" : "Data"} </span>{item.data}{item.competencia ? <p className="mt-1 font-mono text-[10px]">{item.competencia}</p> : null}</td>
        {financeiro ? <>
          {[item.valor, item.pago, item.aberto].map((valor, indice) => <td key={indice} className="tabela-valor-separado text-right!"><Sigilo><Dinheiro centavos={valor} /></Sigilo></td>)}
          {!exibirDominio ? <td className="tabela-valores-agrupados"><dl className="tabela-valores-financeiros">{[{ rotulo: "Devido", valor: item.valor }, { rotulo: item.dominio === "RECEBER" ? "Recebido" : "Pago", valor: item.pago }, { rotulo: "Aberto", valor: item.aberto }].map(({ rotulo, valor }) => <div key={rotulo}><dt>{rotulo}</dt><dd><Sigilo><Dinheiro centavos={valor} /></Sigilo></dd></div>)}</dl></td> : null}
        </> : exibirValor ? <td className="text-right!">{(item.dominio !== "MOVIMENTO" || !item.contabiliza) && <span className="block text-[10px] text-tinta-suave">{item.natureza}</span>}<Sigilo><Dinheiro centavos={item.valor} /></Sigilo></td> : null}
        <td className="text-right!"><div className="flex flex-col items-end gap-2">
          {item.hrefPagamento && <LinkRegistro {...propsLinkRegistro} href={item.hrefPagamento} className={btnPrimario}>Registrar pagamento</LinkRegistro>}
          {item.hrefBaixaRecebimento && <LinkRegistro {...propsLinkRegistro} href={item.hrefBaixaRecebimento} className={btnPrimario}>Dar baixa</LinkRegistro>}
          {item.rateio && item.dominio === "PAGAR" ? <RateioDespesaBotao {...item.rateio} compacto /> : null}
          {item.revisaoRecebimento && item.dominio === "RECEBER" ? <RevisaoRecebimentoBotao chave={item.chave} conferido={registroConferido(item)} /> : null}
          {item.ocultarDetalhe ? null : <LinkRegistro {...propsLinkRegistro} href={item.hrefDetalhe} className="text-xs font-semibold text-oliva-escura hover:underline">Ver detalhes</LinkRegistro>}
          {item.exclusao && <details className="text-xs">
            <summary className="cursor-pointer py-1 font-medium text-tinta-suave hover:underline">Mais ações</summary>
            {selecao?.excluiveis.includes(item.chave) ? <button type="button" disabled={selecao.ocupado} onClick={() => selecao.excluir(item.chave)} className="inline-flex min-h-8 items-center rounded-md px-2 py-1 text-xs font-semibold text-erro underline-offset-4 hover:bg-erro/5 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2" title="Conferir e excluir nesta tela">{item.exclusao.rotulo}</button> : <LinkRegistro {...propsLinkRegistro} href={item.exclusao.href} className="inline-flex min-h-8 items-center rounded-md px-2 py-1 text-xs font-semibold text-erro underline-offset-4 hover:bg-erro/5 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2" title="Revisar o impacto e confirmar a exclusão com histórico">{item.exclusao.rotulo}</LinkRegistro>}
          </details>}
          {item.hrefCadastro ? <Link prefetch={false} href={item.hrefCadastro} className="text-[11px] text-tinta-suave hover:underline">{financeiro || exibirValor ? "Abrir lançamento" : "Abrir cadastro"}</Link> : null}
        </div></td>
      </tr>)}
      {!itens.length ? <tr><td colSpan={4 + Number(exibirDominio) + (financeiro ? 3 : Number(exibirValor))} className="py-12! text-center! text-tinta-suave">Nenhum registro nestes filtros.</td></tr> : null}
      </tbody>
    </table>
  </div>;
}
