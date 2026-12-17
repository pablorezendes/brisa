"use client";

import { useMemo, useRef, useState } from "react";
import { GRUPO_NOME, GRUPOS, NOMES, type Conta, type ItemFila } from "@/lib/contabilidade/tipos";
import { formatarDataCurta } from "@/lib/dominio/periodo";
import { JanelaCadastro } from "./editor-cadastro";
import { btnPrimario, btnSecundario, Card, Dinheiro, inputBase, Selo, Sigilo } from "./ui";

type Props = {
  itens: ItemFila[];
  modo: "distribuir" | "classificar";
  contas: Conta[];
  editavel: boolean;
  admin: boolean;
  empresa: string;
  identificacao?: string;
  buscaInicial?: string;
  mes: string;
  versao: string;
  acao: (dados: FormData) => Promise<void>;
};

const acoes = {
  atribuir: "Vincular à empresa",
  sugestoes: "Aplicar sugestões",
  classificar: "Escolher débito e crédito",
  limpar: "Retirar classificação",
  devolver: "Devolver à distribuição",
};
type Comando = keyof typeof acoes;
const porPagina = 25;
const limite = 500;
const campo = inputBase + " w-full min-w-0";
const rotulo = "grid min-w-0 gap-1 text-xs font-medium text-tinta-suave";
const normalizar = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const campos = { categoria: "Categoria", centro: "Centro de custo", conta: "Conta financeira" };
const filtrosBase = { busca: "", tipo: "", categoria: "", centro: "", conta: "", situacao: "" };

function corresponde(i: ItemFila, f: typeof filtrosBase, busca: string) {
  if (f.tipo && i.tipo !== f.tipo || f.categoria && i.categoria !== f.categoria ||
      f.centro && i.centro !== f.centro || f.conta && i.conta !== f.conta) return false;
  if (busca && !normalizar([i.historico, i.referencia, i.categoria, i.centro, i.conta, i.data,
    formatarDataCurta(i.data)].join(" ")).includes(busca)) return false;
  switch (f.situacao) {
    case "pendentes": return !i.confirmado;
    case "sugestoes": return !i.confirmado && !!i.sugestao;
    case "manual": return !i.confirmado && !i.sugestao;
    case "confirmados": return i.confirmado;
    case "alterados": return i.alterado;
    case "empresa": return i.sugerida;
    default: return true;
  }
}

function ResumoPartida({ item, plano }: { item: ItemFila; plano: Map<string, string> }) {
  return <>
    <Selo nivel={item.confirmado ? "otimo" : item.alterado ? "atencao" : "info"}>
      {item.confirmado ? "Classificado" : item.alterado ? "Origem alterada" : item.sugestao ? "Sugestão" : "A classificar"}
    </Selo>
    {item.sugestao && <div className="mt-1 text-xs leading-relaxed text-tinta-suave">
      <div><strong>Débito</strong> {plano.get(item.sugestao[0]) ?? item.sugestao[0]}</div>
      <div><strong>Crédito</strong> {plano.get(item.sugestao[1]) ?? item.sugestao[1]}</div>
    </div>}
  </>;
}

function Confirmacao({ itens, contas, empresa, identificacao, mes, modo, versao, acao, comando, fechar }:
  Props & { comando: Comando; fechar: () => void }) {
  const [debito, setDebito] = useState("");
  const [credito, setCredito] = useState("");
  const [pendente, setPendente] = useState(false);
  const enviando = useRef(false);
  const n = itens.length;
  const grupos = new Set(itens.map(i => i.grupo)).size;
  const manual = comando === "classificar";
  const destino = comando === "atribuir" || comando === "devolver";
  const descricao = {
    atribuir: "Os títulos e as baixas vinculadas ficam na mesma empresa, inclusive em outros meses. Depois, classifique os lançamentos.",
    devolver: "Os títulos e as respectivas baixas ficam sem empresa até nova distribuição. O grupo precisa estar sem classificações e fora dos meses fechados.",
    limpar: "As partidas selecionadas saem do livro em aberto e voltam à fila de classificação.",
    sugestoes: "Cada lançamento usará o débito e o crédito sugeridos na sua linha.",
    classificar: "O mesmo débito e crédito serão aplicados a todos os itens selecionados. Classificações anteriores serão substituídas.",
  }[comando];
  const opcoes = GRUPOS.map(g => {
    const ativas = contas.filter(c => c.grupo === g && c.ativa);
    return ativas.length ? <optgroup key={g} label={GRUPO_NOME[g]}>
      {ativas.map(c => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nome}</option>)}
    </optgroup> : null;
  });
  return <JanelaCadastro titulo={acoes[comando]} descricao={descricao} ocupado={pendente} fechar={fechar}>
    <form className="flex min-h-0 flex-col" aria-busy={pendente} action={async dados => {
      if (enviando.current) return;
      enviando.current = true;
      setPendente(true);
      try { await acao(dados); } finally { fechar(); }
    }}>
      {Object.entries({ empresa, mes, versao, aba: modo, comando }).map(([name, value]) =>
        <input key={name} type="hidden" name={name} value={value} />)}
      {itens.map(i => <input key={i.id} type="hidden" name="item" value={i.id} />)}
      <div className="janela-financeira-conteudo grid gap-4">
        <div className="grid gap-2 rounded-lg border border-contorno bg-carta p-3 text-[13px]">
          {identificacao && <p className="font-semibold text-oliva [overflow-wrap:anywhere]">{identificacao}</p>}
          <strong>{n === 1 ? "1 item selecionado" : n + " itens selecionados"} · {mes.slice(5)}/{mes.slice(0, 4)}</strong>
          {destino && <p className="text-xs text-tinta-suave">{grupos === 1 ? "1 grupo" : grupos + " grupos"} · A ação vale para cada grupo inteiro.</p>}
          {Object.entries(NOMES).map(([tipo, nome]) => {
            const linhas = itens.filter(i => i.tipo === tipo);
            return linhas.length ? <div className="flex flex-wrap justify-between gap-2" key={tipo}>
              <span>{nome} ({linhas.length})</span>
              <Sigilo><Dinheiro centavos={linhas.reduce((s, i) => s + i.valor, 0)} destaque /></Sigilo>
            </div> : null;
          })}
          <details className="border-t border-contorno pt-2 text-xs">
            <summary className="cursor-pointer font-semibold text-oliva">Ver itens selecionados</summary>
            <ul className="mt-2 max-h-48 divide-y divide-contorno overflow-auto">
              {itens.map(i => <li key={i.id} className="grid gap-1 py-2 [overflow-wrap:anywhere]">
                <div className="flex flex-wrap justify-between gap-1 font-semibold">
                  <span>{formatarDataCurta(i.data)} · {NOMES[i.tipo]}</span>
                  <Sigilo><Dinheiro centavos={i.valor} /></Sigilo>
                </div>
                <span>{[i.historico, i.referencia].filter(Boolean).join(" · ")}</span>
                {comando === "sugestoes" && i.sugestao && <span className="text-tinta-suave">Débito {i.sugestao[0]} · Crédito {i.sugestao[1]}</span>}
              </li>)}
            </ul>
          </details>
        </div>
        {manual && <>
          <label className={rotulo}>Débito
            <select required name="debito" className={campo} value={debito} onChange={e => setDebito(e.target.value)}>
              <option value="">Selecione a conta de débito</option>{opcoes}
            </select>
          </label>
          <label className={rotulo}>Crédito
            <select required name="credito" className={campo} value={credito} onChange={e => setCredito(e.target.value)}>
              <option value="">Selecione a conta de crédito</option>{opcoes}
            </select>
          </label>
          {debito && credito === debito && <p role="alert" className="text-xs text-erro">Escolha contas diferentes para débito e crédito.</p>}
        </>}
        <p className="text-xs text-tinta-suave">O saldo do caixa, os títulos e as baixas do Financeiro permanecem iguais.</p>
      </div>
      <footer className="janela-financeira-rodape flex flex-wrap justify-end gap-2">
        <button type="button" className={btnSecundario} disabled={pendente} onClick={fechar}>Cancelar</button>
        <button type="submit" className={btnPrimario} disabled={pendente || (manual && (!debito || !credito || debito === credito))}>
          {pendente ? "Salvando…" : "Confirmar"}
        </button>
      </footer>
    </form>
  </JanelaCadastro>;
}

export function FilaContabil(props: Props) {
  if (props.modo === "distribuir" && !props.admin) return null;
  // Uma mudança na base invalida a seleção anterior, inclusive após salvar o lote.
  return <Fila key={[props.empresa, props.mes, props.modo, props.versao, props.editavel, props.admin,props.buscaInicial].join(":")} {...props} />;
}

function Fila(props: Props) {
  const { itens, modo, contas, editavel, admin } = props;
  const distribuir = modo === "distribuir";
  const [filtros, setFiltros] = useState({ ...filtrosBase, busca:distribuir ? props.buscaInicial??"" : "", situacao: distribuir ? "" : "pendentes" });
  const [pagina, setPagina] = useState(1);
  const [selecao, setSelecao] = useState(new Set<string>());
  const [comando, setComando] = useState<Comando | null>(null);
  const inicio = useRef<HTMLDivElement>(null);
  const plano = useMemo(() => new Map(contas.map(c => [c.codigo, c.codigo + " · " + c.nome])), [contas]);
  const opcoes = useMemo(() => (Object.keys(campos) as (keyof typeof campos)[]).map(k => ({
    k, valores: [...new Set(itens.map(i => i[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")),
  })), [itens]);
  const filtrados = useMemo(() => {
    const busca = normalizar(filtros.busca);
    return itens.filter(i => corresponde(i, filtros, busca));
  }, [itens, filtros]);
  const paginas = Math.max(1, Math.ceil(filtrados.length / porPagina));
  const visiveis = filtrados.slice((pagina - 1) * porPagina, pagina * porPagina);
  const marcados = filtrados.filter(i => selecao.has(i.id));
  const n = marcados.length;
  const marcadosPagina = visiveis.filter(i => selecao.has(i.id)).length;
  const todos = marcadosPagina === visiveis.length;
  const sugeridos = marcados.every(i => !i.confirmado && i.sugestao);
  const comClassificacao = marcados.every(i => i.confirmado || i.alterado);
  const impedirDevolucao = marcados.some(i => i.devolucaoBloqueada || i.confirmado || i.alterado);

  function filtrar(novos: Partial<typeof filtrosBase>) {
    setFiltros({ ...filtros, ...novos });
    setPagina(1);
    setSelecao(new Set());
  }
  function marcar(linhas: ItemFila[], ativo: boolean) {
    const ids = new Set(selecao);
    for (const i of linhas) {
      if (ativo) ids.add(i.id);
      else ids.delete(i.id);
    }
    if (ids.size <= limite) setSelecao(ids);
  }
  function irPara(p: number) {
    setPagina(p);
    inicio.current?.focus({ preventScroll: true });
    inicio.current?.scrollIntoView({ block: "start" });
  }
  const navegacao = paginas > 1 && <nav className="flex flex-wrap items-center justify-center gap-2 text-xs tabular-nums" aria-label="Páginas dos lançamentos">
    <button type="button" className={btnSecundario} disabled={pagina === 1} onClick={() => irPara(pagina - 1)}>Anterior</button>
    <span>Página {pagina} de {paginas}</span>
    <button type="button" className={btnSecundario} disabled={pagina >= paginas} onClick={() => irPara(pagina + 1)}>Próxima</button>
  </nav>;
  function botao(acao: Comando, primario = false) {
    return <button type="button" className={primario ? btnPrimario : btnSecundario} aria-haspopup="dialog" onClick={() => setComando(acao)}>{acoes[acao]}</button>;
  }
  const subtitulo = !editavel ? "Modo de consulta." : distribuir
    ? "Selecione os lançamentos desta empresa. Cada título e suas baixas ficam juntos no mesmo CNPJ."
    : "Selecione os lançamentos para aplicar as sugestões ou escolher as contas de débito e crédito.";

  return <Card className="@container/fila overflow-hidden">
    <div className="grid gap-4 p-4">
      <div>
        <h2 className="font-semibold text-tinta">{distribuir ? "Lançamentos sem empresa" : "Classificação dos lançamentos"}</h2>
        <p className="mt-1 text-xs leading-relaxed text-tinta-suave">{subtitulo}</p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] items-end gap-3">
        <label className={rotulo}>Buscar
          <input type="search" value={filtros.busca} onChange={e => filtrar({ busca: e.target.value })} placeholder="Histórico ou referência" className={campo} />
        </label>
        <label className={rotulo}>Situação
          <select className={campo} value={filtros.situacao} onChange={e => filtrar({ situacao: e.target.value })}>
            <option value="">Todas</option>
            {distribuir ? <option value="empresa">CNPJ sugerido</option> : <>
              <option value="pendentes">Pendentes</option>
              <option value="sugestoes">Com sugestão</option>
              <option value="manual">Sem sugestão</option>
              <option value="alterados">Origem alterada</option>
              <option value="confirmados">Classificados</option>
            </>}
          </select>
        </label>
        <label className={rotulo}>Tipo
          <select className={campo} value={filtros.tipo} onChange={e => filtrar({ tipo: e.target.value })}>
            <option value="">Todos</option>
            {Object.entries(NOMES).map(([k, nome]) => <option key={k} value={k}>{nome}</option>)}
          </select>
        </label>
        {opcoes.map(({ k, valores }) => valores.length > 0 && <label key={k} className={rotulo}>{campos[k]}
          <select className={campo} value={filtros[k]} onChange={e => filtrar({ [k]: e.target.value })}>
            <option value="">{k === "centro" ? "Todos" : "Todas"}</option>
            {valores.map(v => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>)}
      </div>
    </div>
    <div ref={inicio} tabIndex={-1} className="scroll-mt-20 border-y border-contorno bg-slate-50 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="font-semibold tabular-nums">{filtrados.length} de {itens.length} {itens.length === 1 ? "lançamento" : "lançamentos"}</span>
          <button type="button" className="font-semibold text-oliva underline underline-offset-2" onClick={() => filtrar(filtrosBase)}>Ver todos</button>
        </div>
        {navegacao}
      </div>
      {editavel && visiveis.length > 0 && <div className="mt-3 grid gap-2 border-t border-contorno pt-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <input type="checkbox" className="size-4 accent-oliva" checked={todos} ref={el => { if (el) el.indeterminate = !!marcadosPagina && !todos; }}
              disabled={!todos && n - marcadosPagina + visiveis.length > limite} onChange={e => marcar(visiveis, e.target.checked)} />
            Selecionar página
          </label>
          {paginas > 1 && filtrados.length <= limite && n < filtrados.length &&
            <button type="button" className="font-semibold text-oliva underline" onClick={() => marcar(filtrados, true)}>Selecionar os {filtrados.length} resultados</button>}
          {n > 0 && <button type="button" className="font-semibold text-oliva underline" onClick={() => setSelecao(new Set())}>Limpar seleção</button>}
          <span className="text-tinta-suave">A seleção continua entre páginas e é limpa ao filtrar. Máximo de {limite} por vez.</span>
        </div>
        {n > 0 && <div className="flex flex-wrap items-center gap-2">
          <strong role="status" className="mr-1 text-sm">{n === 1 ? "1 selecionado" : n + " selecionados"}</strong>
          {distribuir ? botao("atribuir", true) : <>
            {sugeridos && botao("sugestoes", true)}
            {botao("classificar", !sugeridos)}
            {comClassificacao && botao("limpar")}
            {admin && !impedirDevolucao && botao("devolver")}
          </>}
        </div>}
        {!distribuir && !sugeridos && marcados.some(i => !i.confirmado && i.sugestao) &&
          <p className="text-tinta-suave">Para aplicar sugestões em lote, filtre por “Com sugestão” e selecione os resultados.</p>}
        {admin && !distribuir && impedirDevolucao &&
          <p className="text-tinta-suave">Para mudar a empresa, o grupo precisa estar sem classificações e fora de meses fechados.</p>}
      </div>}
    </div>
    {!visiveis.length ? <p className="p-5 text-sm text-tinta-suave">
      {distribuir && !itens.length ? "Nenhum lançamento aguarda distribuição neste mês."
        : filtros.situacao === "pendentes" && itens.length && itens.every(i => i.confirmado)
          ? "Todos os itens desta lista estão classificados. Use “Ver todos” para consultá-los."
          : "Nenhum lançamento para os filtros selecionados."}
    </p> : <table className="w-full text-left text-[13px] @max-4xl/fila:block">
      <caption className="sr-only">{distribuir ? "Lançamentos disponíveis para distribuição" : "Lançamentos do livro contábil"}</caption>
      <thead className="text-[10px] font-bold uppercase tracking-wider text-tinta-suave @max-4xl/fila:sr-only">
        <tr>
          <th className="p-3" scope="col">Data e tipo</th>
          <th className="p-3" scope="col">Histórico e referência</th>
          <th className="p-3" scope="col">Categoria e destino</th>
          <th className="p-3" scope="col">{distribuir ? "Empresa" : "Classificação"}</th>
          <th className="p-3 text-right" scope="col">Valor</th>
        </tr>
      </thead>
      <tbody className="@max-4xl/fila:block">{visiveis.map(i => {
        const marcado = selecao.has(i.id);
        return <tr key={i.id} className="border-t border-contorno align-top [overflow-wrap:anywhere] hover:bg-emerald-50/40 has-checked:bg-emerald-50 @max-4xl/fila:grid @max-4xl/fila:grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] @max-4xl/fila:gap-2 @max-4xl/fila:p-4 @max-4xl/fila:[&>td]:p-0">
          <td className="p-3">
            <label className="flex w-fit items-start gap-2 whitespace-nowrap">
              {editavel && <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-oliva" checked={marcado} disabled={!marcado && n >= limite}
                aria-label={["Selecionar", NOMES[i.tipo], formatarDataCurta(i.data), i.historico, i.referencia].join(" ")} onChange={e => marcar([i], e.target.checked)} />}
              <span><time dateTime={i.data} className="tabular-nums">{formatarDataCurta(i.data)}</time>
                <span className="block text-xs text-tinta-suave">{NOMES[i.tipo]}</span>
              </span>
            </label>
          </td>
          <td className="min-w-0 p-3 font-medium">{i.historico || "Sem histórico"}<div className="text-xs font-normal text-tinta-suave">{i.referencia}</div></td>
          <td className="min-w-0 p-3">{i.categoria || "Sem categoria"}<div className="text-xs text-tinta-suave">{[i.centro, i.conta].filter(Boolean).join(" · ")}</div></td>
          <td className="min-w-0 p-3">{distribuir
            ? <Selo nivel={i.sugerida ? "info" : "neutro"}>{i.sugerida ? "CNPJ sugerido" : "Sem vínculo"}</Selo>
            : <ResumoPartida item={i} plano={plano} />}</td>
          <td className="p-3 text-right whitespace-nowrap @max-4xl/fila:text-left"><Sigilo><Dinheiro centavos={i.valor} destaque /></Sigilo></td>
        </tr>;
      })}</tbody>
    </table>}
    {(paginas > 1 || n > 0) && <div className="flex flex-wrap items-center justify-center gap-3 border-t border-contorno p-3">
      {n > 0 && <button type="button" className={btnSecundario} onClick={() => irPara(pagina)}>Voltar às ações ({n}) ↑</button>}
      {navegacao}
    </div>}
    {comando && editavel && n > 0 && <Confirmacao {...props} itens={marcados} comando={comando} fechar={() => setComando(null)} />}
  </Card>;
}
