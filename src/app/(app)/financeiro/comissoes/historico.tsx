"use client";

import { useRef, useState, useTransition } from "react";
import { BotaoSigilo, useValoresVisiveis } from "@/components/botao-sigilo";
import { JanelaCadastro } from "@/components/editor-cadastro";
import { Card, Dinheiro, Sigilo, btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import type { EscolhaHistorico, ItemHistorico } from "@/lib/comissoes/historico-tipos";
import { lerPercentual, percentual } from "@/lib/comissoes/percentual";
import { parseBRL } from "@/lib/dominio/dinheiro";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import { revisarHistorico } from "./actions";

type Props = { itens: ItemHistorico[]; empreendimentos: { id: string; nome: string }[] };
type Estado = ItemHistorico["estado"];
const abas: Record<Estado, string> = {
  PENDENTE: "Para conferir", AUTOMATICO: "Automáticos", REVISADO: "Revisados", FORA: "Sem comissão",
};

function valor(centavos: number | null) {
  return centavos === null ? "—" : <Sigilo><Dinheiro centavos={centavos} /></Sigilo>;
}

function normalizar(texto: string) {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function agrupar(itens: ItemHistorico[]) {
  const grupos = new Map<string, ItemHistorico[]>();
  for (const item of itens) {
    const chave = JSON.stringify([item.plano, item.motivo]);
    const grupo = grupos.get(chave) ?? [];
    grupo.push(item);
    grupos.set(chave, grupo);
  }
  return grupos;
}

export function HistoricoWidesys({ itens, empreendimentos }: Props) {
  const [aba, selecionar] = useState<Estado>("PENDENTE");
  const [busca, buscar] = useState("");
  const [selecao, abrir] = useState<ItemHistorico[]>([]);
  const [aviso, avisar] = useState("");
  const termo = normalizar(busca);
  const contagem = { PENDENTE: 0, AUTOMATICO: 0, REVISADO: 0, FORA: 0 };
  const resultados = itens.filter(i => {
    contagem[i.estado]++;
    return i.estado === aba && (!termo || normalizar([i.legadoId, i.plano, i.imovel, i.empreendimento, i.mes, formatarCompetencia(i.mes)].join(" ")).includes(termo));
  });

  return <Card>
    <div className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Recebimentos do Widesys</h2>
          <p className="mt-1 text-sm text-tinta-suave">A comissão incide sobre o aluguel recebido. IPTU e condomínio ficam fora da base.</p>
        </div>
        <BotaoSigilo />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Situação da comissão" className="flex flex-wrap gap-2">
          {(Object.keys(abas) as Estado[]).map(estado => <button type="button" key={estado} aria-pressed={aba === estado}
            onClick={() => { selecionar(estado); buscar(""); avisar(""); }}
            className={"rounded-lg border px-3 py-2 text-xs font-semibold " + (estado === aba ? "border-oliva bg-oliva/10 text-oliva" : "border-contorno hover:bg-fundo")}>
            {abas[estado]} <span className="ml-1 tabular-nums">{contagem[estado]}</span>
          </button>)}
        </div>
        <input type="search" value={busca} placeholder="Título, plano, imóvel ou mês" aria-label="Buscar nos recebimentos do Widesys"
          className={inputBase + " w-full sm:w-64"} onChange={e => buscar(e.target.value)} />
      </div>
      {aviso && <p role="status" className="text-sm font-semibold text-oliva">{aviso}</p>}
      {!resultados.length && <p className="text-sm text-tinta-suave">{termo ? "Nada encontrado. Tente outra busca." : aba === "PENDENTE"
        ? "Nenhum recebimento precisa de conferência neste período." : "Nenhum recebimento nesta situação."}</p>}
    </div>
    {aba === "PENDENTE" ? Array.from(agrupar(resultados), ([chave, grupo]) => {
      const primeiro = grupo[0];
      const elegiveis = grupo.filter(i => !i.fechado && !i.manual && i.base !== null && i.base > 0);
      const lote = elegiveis.slice(0, 500);
      return <section key={chave} className="border-t border-contorno">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-fundo px-5 py-3">
          <div className="min-w-0 flex-1 basis-64">
            <h3 className="break-words text-sm font-semibold">{primeiro.plano || "Sem plano de contas"} · {grupo.length} {grupo.length === 1 ? "título" : "títulos"}</h3>
            <p className="mt-1 text-xs leading-relaxed text-tinta-suave">{primeiro.motivo}</p>
          </div>
          {lote.length > 1 && <button type="button" className={btnSecundario} onClick={() => abrir(lote)}>
            {elegiveis.length > lote.length ? "Definir empreendimento para os primeiros 500 títulos" : "Definir empreendimento para " + lote.length + " títulos"}
          </button>}
        </div>
        <Titulos key={termo} itens={grupo} abrir={abrir} />
      </section>;
    }) : resultados.length > 0 && <Titulos key={aba + termo} itens={resultados} abrir={abrir} />}
    {selecao.length > 0 && <Conferencia itens={selecao} empreendimentos={empreendimentos} fechar={mensagem => {
      abrir([]);
      avisar(mensagem || "");
    }} />}
  </Card>;
}

function Titulos({ itens, abrir }: { itens: ItemHistorico[]; abrir: (itens: ItemHistorico[]) => void }) {
  const [pagina, mudar] = useState(1);
  const total = Math.ceil(itens.length / 20);
  const atual = Math.min(pagina, total);
  return <>
    <div className="overflow-x-auto" role="region" aria-label="Títulos recebidos do Widesys" tabIndex={0}>
      <table className="tabela w-full">
        <thead><tr>
          <th scope="col">Título e imóvel</th><th scope="col">Empreendimento</th>
          <th scope="col" className="text-right">Recebido</th><th scope="col" className="text-right">Base de aluguel</th>
          <th scope="col" className="text-right">Comissão</th><th scope="col" className="text-right">Ação</th>
        </tr></thead>
        <tbody>{itens.slice((atual - 1) * 20, atual * 20).map(i => <tr key={i.id}>
          <td>
            <strong>#{i.legadoId} · {formatarCompetencia(i.mes)}</strong>
            <p className="text-xs text-tinta-suave">{i.imovel || i.plano}</p>
          </td>
          <td>{i.empreendimento || "—"}{i.fechado && <p className="text-xs text-tinta-suave">Mês fechado</p>}</td>
          <td className="text-right">{valor(i.recebido)}</td>
          <td className="text-right">{valor(i.base)}</td>
          <td className="text-right">{valor(i.comissao)}
            {i.taxaBps !== null && <p className="text-xs text-tinta-suave"><Sigilo>{percentual(i.taxaBps)}%</Sigilo></p>}
          </td>
          <td className="text-right">
            <button type="button" className="py-2 text-xs font-semibold text-oliva hover:underline" onClick={() => abrir([i])}>
              {i.fechado ? "Ver detalhes" : i.manual ? "Ver decisão" : i.estado === "PENDENTE" ? "Conferir" : "Ver detalhes"}<span className="sr-only"> do título {i.legadoId}</span>
            </button>
          </td>
        </tr>)}</tbody>
      </table>
    </div>
    {total > 1 && <div className="flex flex-wrap items-center justify-end gap-2 p-4 text-xs">
      <button type="button" className={btnSecundario} disabled={atual <= 1} onClick={() => mudar(atual - 1)}>Anterior</button>
      <span aria-live="polite">Página {atual} de {total}</span>
      <button type="button" className={btnSecundario} disabled={atual >= total} onClick={() => mudar(atual + 1)}>Próxima</button>
    </div>}
  </>;
}

function Composicao({ item }: { item: ItemHistorico }) {
  const evidencia = item.evidencia?.trim();
  const dados = [
    ["Aluguel", item.aluguel], ["IPTU", item.iptu], ["Condomínio", item.cond],
    ["Outros", item.outros], ["Acréscimos", item.acrescimos], ["Descontos", item.abatimento],
    ["Recebido", item.recebido], ["Base da comissão", item.base], ["Comissão", item.comissao],
  ] as const;
  return <>
    {evidencia && normalizar(evidencia) !== normalizar(item.motivo) && (
      <aside aria-label="Conferência da baixa no Widesys" className="mb-2 rounded-lg border border-contorno px-3 py-2">
        <p className="text-xs font-semibold text-oliva">Conferência da baixa no Widesys</p>
        <p className="mt-1 break-words text-sm leading-relaxed">{evidencia}</p>
      </aside>
    )}
    <dl className="grid grid-cols-2 gap-3 rounded-lg bg-fundo p-3 sm:grid-cols-3">
      {dados.map(([nome, quantia]) => <div key={nome}>
        <dt className="text-xs text-tinta-suave">{nome}</dt><dd className="font-semibold">{valor(quantia)}</dd>
      </div>)}
    </dl>
  </>;
}

export function DetalhesRecebimentos({ itens }: { itens: ItemHistorico[] }) {
  if (itens.length === 0) return null;
  if (itens.length === 1) return <Composicao item={itens[0]} />;
  return <details>
    <summary className="cursor-pointer font-semibold text-oliva">Ver os {itens.length} títulos, valores e baixas</summary>
    {itens.map(i => <section className="mt-3" key={i.id}>
      <h3 className="mb-1 break-words text-xs font-semibold">#{i.legadoId} · {formatarCompetencia(i.mes)} · {i.imovel || i.plano}</h3>
      <Composicao item={i} />
    </section>)}
  </details>;
}

function lerBase(texto: string) {
  const valor = texto.trim();
  if (!/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)$/.test(valor)) return null;
  return parseBRL(valor.includes(",") ? valor : valor.replace(/\.(?=\d{3})/g, ""));
}

function Conferencia({ itens, empreendimentos, fechar }: Props & { fechar: (aviso?: string) => void }) {
  const primeiro = itens[0];
  const lote = itens.length > 1;
  const podeRevisar = primeiro.estado === "PENDENTE" && !primeiro.fechado && !primeiro.manual;
  const podeDesfazer = primeiro.manual && !primeiro.fechado;
  const [empreendimentoId, vincular] = useState(!lote && empreendimentos.some(e => e.id === primeiro.empreendimentoId) ? primeiro.empreendimentoId! : "");
  const [textoBase, digitarBase] = useState("");
  const [taxa, digitarTaxa] = useState("");
  const [excluir, isentar] = useState(false);
  const [confirmado, confirmar] = useState(false);
  const [erro, informar] = useState("");
  const [salvando, enviar] = useTransition();
  const bloqueado = useRef(false);
  const visivel = useValoresVisiveis();

  const informarBase = primeiro.base === null;
  const teto = primeiro.aluguel > 0 ? Math.min(primeiro.recebido, primeiro.aluguel) : primeiro.recebido;
  const base = informarBase ? lerBase(textoBase) : itens.reduce((soma, i) => soma + (i.base ?? 0), 0);
  const baseValida = base !== null && (!informarBase || base <= teto);
  const taxaValida = !taxa.trim() || lerPercentual(taxa) !== undefined;
  const acao = podeDesfazer ? "DESFAZER" : excluir ? "EXCLUIR" : "CONFIRMAR";
  const precisaConfirmar = lote || acao !== "CONFIRMAR";
  const pronto = (podeRevisar || podeDesfazer) && (!precisaConfirmar || confirmado) && visivel && !salvando
    && (acao !== "CONFIRMAR" || (empreendimentoId && taxaValida && baseValida));

  function salvar() {
    if (!pronto || bloqueado.current) return;
    const escolhas: EscolhaHistorico[] = itens.map(({ id, versao }) => {
      const escolha: EscolhaHistorico = { id, versao, acao };
      if (acao === "CONFIRMAR") {
        escolha.empreendimentoId = empreendimentoId;
        if (informarBase && base !== null) escolha.base = base;
        if (taxa.trim()) escolha.percentual = taxa.trim();
      }
      return escolha;
    });
    bloqueado.current = true;
    informar("");
    enviar(async () => {
      try {
        const r = await revisarHistorico(escolhas);
        if (r.erro) return informar(r.erro);
        fechar(podeDesfazer ? "Decisão desfeita. O título voltou à análise automática."
          : lote ? "Empreendimento definido para " + (r.quantidade ?? itens.length) + " títulos."
          : "Decisão salva para o título #" + primeiro.legadoId + ".");
      } catch {
        informar("Não foi possível confirmar a gravação. Atualize a página e confira a lista antes de tentar novamente.");
      } finally {
        bloqueado.current = false;
      }
    });
  }

  return <JanelaCadastro titulo={lote ? "Atribuir " + itens.length + " títulos" : "Título #" + primeiro.legadoId + " · " + formatarCompetencia(primeiro.mes)}
    descricao={lote ? primeiro.plano : [primeiro.plano, primeiro.imovel, primeiro.empreendimento].filter(Boolean).join(" · ")}
    ocupado={salvando} fechar={() => { if (!bloqueado.current) fechar(); }}>
    <form className="flex min-h-0 flex-col text-sm" aria-busy={salvando} onSubmit={e => { e.preventDefault(); salvar(); }}>
      <div className="janela-financeira-conteudo space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex-1 basis-60 font-semibold">{primeiro.motivo}</p>
          <BotaoSigilo />
        </div>
        {lote && (
          <div className="rounded-lg bg-fundo p-3">
            <p>Base total de aluguel <strong>{valor(base)}</strong></p>
            <p className="mt-1 text-xs text-tinta-suave">Somente títulos com base identificada e mês aberto. As bases individuais serão mantidas.</p>
          </div>
        )}
        <DetalhesRecebimentos itens={itens} />
        {!lote && <>
          {primeiro.taxaBps !== null && <p>Taxa aplicada <strong><Sigilo>{percentual(primeiro.taxaBps)}%</Sigilo></strong></p>}
          {primeiro.fechado && <p className="font-semibold">Competência fechada. Título disponível apenas para consulta.</p>}
        </>}
        {(podeRevisar || podeDesfazer) && <>
          {!visivel && <p className="font-semibold text-oliva">Clique em “Ver valores” para conferir antes de salvar.</p>}
          <fieldset disabled={salvando || !visivel} className="min-w-0 space-y-3">
            {podeRevisar && !lote && <label className="flex items-center gap-2">
              <input type="checkbox" checked={excluir} onChange={e => { isentar(e.target.checked); confirmar(false); }} />
              Sem comissão para este título
            </label>}
            {acao === "CONFIRMAR" && <>
              {informarBase && <label className="block">
                <span className="font-semibold">Aluguel efetivamente recebido (R$)</span>
                <input inputMode="decimal" className={inputBase + " mt-1 w-full"} value={visivel ? textoBase : ""} placeholder={visivel ? "0,00" : "••••"}
                  aria-invalid={!!textoBase && !baseValida} onChange={e => digitarBase(e.target.value)} />
                <span className={"mt-1 block text-xs " + (textoBase && !baseValida ? "text-erro" : "text-tinta-suave")}>
                  Confira a composição no comprovante. Informe até {valor(teto)}, descontando encargos, IPTU e condomínio.
                </span>
              </label>}
              <label className="block font-semibold">Empreendimento
                <select className={inputBase + " mt-1 w-full"} value={empreendimentoId} onChange={e => { vincular(e.target.value); confirmar(false); }}>
                  <option value="">Selecione o empreendimento</option>
                  {empreendimentos.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="font-semibold">Taxa de comissão (%) · opcional</span>
                <input inputMode="decimal" value={visivel ? taxa : ""} placeholder={visivel ? "Usar taxa vigente" : "••••"} className={inputBase + " mt-1 w-full"}
                  aria-invalid={!taxaValida} onChange={e => { digitarTaxa(e.target.value); confirmar(false); }} />
                <span className={"mt-1 block text-xs " + (taxaValida ? "text-tinta-suave" : "text-erro")}>
                  {taxaValida ? "Em branco, usa a taxa do empreendimento em cada competência." : "Informe de 0 a 100, com até duas casas decimais."}
                </span>
              </label>
            </>}
            <p className="text-xs leading-relaxed text-tinta-suave">A decisão afeta apenas a comissão. Os títulos, as baixas e o caixa permanecem iguais.</p>
            {precisaConfirmar && <label className="flex items-start gap-2 font-semibold">
              <input type="checkbox" className="mt-1" checked={confirmado} onChange={e => confirmar(e.target.checked)} />
              {lote ? "Confirmo que os " + itens.length + " títulos pertencem ao empreendimento selecionado."
                : podeDesfazer ? "Desfazer a decisão e avaliar novamente pelas regras automáticas." : "Confirmo que este título deve ficar fora do cálculo."}
            </label>}
          </fieldset>
        </>}
      </div>
      <footer className="janela-financeira-rodape">
        {erro && <p role="alert" className="mb-3 text-sm font-semibold text-erro">{erro}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={btnSecundario} disabled={salvando} onClick={() => fechar()}>Fechar</button>
          {(podeRevisar || podeDesfazer) && <button type="submit" disabled={!pronto} className={btnPrimario}>
            {salvando ? "Salvando…" : podeDesfazer ? "Desfazer decisão" : lote ? "Aplicar a " + itens.length + " títulos" : "Salvar decisão"}
          </button>}
        </div>
      </footer>
    </form>
  </JanelaCadastro>;
}
