"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { formatarCnpj, type PainelDistribuicao } from "@/lib/contabilidade/tipos";
import { formatarCompetencia, normalizar } from "@/lib/dominio/normalizacao";
import { JanelaCadastro } from "./editor-cadastro";
import { btnPrimario, btnSecundario, Card, inputBase } from "./ui";

type Props = {
  painel: PainelDistribuicao;
  empresas: { id: string; nome: string; cnpj: string; inicio: string }[];
  empresa: string;
  mes: string;
  acao: (form: FormData) => Promise<void>;
};
type Grupo = PainelDistribuicao["grupos"][number];
type Regra = PainelDistribuicao["regras"][number];
type Empresa = Props["empresas"][number];
type Escolha = { grupo: Grupo; destino: Empresa };

const limite = 500;
const rotulo = "grid min-w-0 gap-1 text-xs font-medium text-tinta-suave";
const campo = inputBase + " min-w-0 w-full truncate";
const dica = "text-xs leading-relaxed text-tinta-suave";
const link = "text-xs font-semibold text-oliva-escura underline underline-offset-4";
const quantidade = (n: number, nome: string) => n.toLocaleString("pt-BR") + " " + nome + (n === 1 ? "" : "s");
const total = (lista: { quantidade: number }[]) => lista.reduce((soma, item) => soma + item.quantidade, 0);
const identificar = (e: Empresa) => e.nome + " · " + formatarCnpj(e.cnpj);
const nomeDaRegra = (regra: Regra, empresas: Empresa[]) => {
  const empresa = empresas.find(e => e.id === regra.empresaId);
  return empresa ? identificar(empresa) : "Empresa indisponível";
};
const semEmpreendimento = (item: Grupo | Regra) => item.empreendimento === "Sem empreendimento";
const nomeGrupo = (item: Grupo | Regra) => item.empreendimento + (item.pelaCategoria ? " · pela categoria" : "");
const avisoCategoria = "Quando o nome vem da categoria, a regra só vale para essa categoria sem centro de custo preenchido.";

function abrirSecao(id: string) {
  const secao = document.getElementById(id);
  if (secao instanceof HTMLDetailsElement) {
    secao.open = true;
    secao.querySelector("summary")?.focus({ preventScroll: true });
    secao.scrollIntoView({ block: "start" });
  }
}

function Confirmar({ painel, empresas, empresa, mes, acao, escolhas, regra, fechar }: Props & {
  escolhas: Escolha[];
  regra?: Regra;
  fechar: () => void;
}) {
  const [salvando, setSalvando] = useState(false);
  const envio = useRef(false);
  const grupos = escolhas.map(e => e.grupo);
  const titulo = regra ? "Desativar esta regra?" : "Confira os CNPJs de destino";
  const descricao = regra
    ? "Os vínculos já feitos ficam preservados. Novos lançamentos desse grupo voltarão para a distribuição."
    : "A escolha vale para as pendências de todas as competências e para os próximos lançamentos com o mesmo empreendimento e categoria.";
  return <JanelaCadastro titulo={titulo} descricao={descricao} ocupado={salvando} fechar={fechar}>
    <form className="flex min-h-0 flex-col" aria-busy={salvando} action={async form => {
      if (envio.current) return;
      envio.current = true;
      setSalvando(true);
      try { await acao(form); } finally { fechar(); }
    }}>
      {Object.entries({ empresa, mes, versao: painel.versao, aba: "grupos", confirmar: "sim",
        comando: regra ? "desativarRegra" : "salvarRegras" }).map(([name, value]) =>
        <input key={name} type="hidden" name={name} value={value} />)}
      {regra ? <input type="hidden" name="regra" value={regra.id} />
        : <input type="hidden" name="escolhas" value={JSON.stringify(escolhas.map(({ grupo, destino }) =>
          ({ id: grupo.id, empresaId: destino.id })))} />}
      <div className="janela-financeira-conteudo grid gap-3 text-[13px] [overflow-wrap:anywhere]">
        {regra ? <>
          <div className="rounded-lg border border-contorno bg-carta p-3">
            <strong>{nomeGrupo(regra)} · {regra.categoria}</strong>
            <p>{nomeDaRegra(regra, empresas)}</p>
            <p className={dica}>{quantidade(regra.quantidade, "vínculo")} com esta regra</p>
          </div>
          {!!escolhas.length && <p className="text-amber-900">Você perderá as escolhas que ainda não salvou.</p>}
        </> : <>
          <strong>{quantidade(grupos.length, "grupo")} · {quantidade(total(grupos), "pendência")}</strong>
          {grupos.some(semEmpreendimento) && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            A regra de “Sem empreendimento” só vale para lançamentos da mesma categoria sem empreendimento identificado.
          </p>}
          {grupos.some(g => g.pelaCategoria) && <p className={dica}>{avisoCategoria}</p>}
          {empresas.map(e => {
            const lista = escolhas.filter(x => x.destino.id === e.id).map(x => x.grupo);
            return lista.length > 0 && <section key={e.id} className="rounded-lg border border-contorno bg-carta p-3">
              <h3 className="font-semibold text-oliva-escura">{identificar(e)}</h3>
              <p className={dica}>{quantidade(total(lista), "pendência")}</p>
              <ul className="mt-2 divide-y divide-contorno">
                {lista.map(g => <li key={g.id} className="flex justify-between gap-3 py-1.5">
                  <span>{nomeGrupo(g)} · {g.categoria}</span><strong>{g.quantidade}</strong>
                </li>)}
              </ul>
            </section>;
          })}
          <p className={dica}>O título e suas baixas permanecem juntos. Os vínculos existentes e o saldo do caixa continuam iguais.</p>
        </>}
      </div>
      <footer className="janela-financeira-rodape flex flex-wrap justify-end gap-2">
        <button type="button" className={btnSecundario} disabled={salvando} onClick={fechar}>Cancelar</button>
        <button type="submit" className={btnPrimario} disabled={salvando}>
          {salvando ? "Salvando…" : regra ? "Desativar regra" : "Salvar e ativar regras"}
        </button>
      </footer>
    </form>
  </JanelaCadastro>;
}

function Excecoes({ excecoes }: Pick<PainelDistribuicao, "excecoes">) {
  if (!excecoes.length) return null;
  return <Card nivel="atencao">
    <details id="conferencia-individual" className="scroll-mt-24 p-4 text-[13px]">
      <summary className="cursor-pointer font-semibold">Conferência individual · {quantidade(total(excecoes), "pendência")}</summary>
      <p className={dica + " mt-1"}>Estes itens ficam fora das regras automáticas. Abra o registro para conferir o destino na competência de origem.</p>
      <ul className="mt-2 divide-y divide-contorno">
        {excecoes.map((ex, i) => <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="flex-1 basis-56 [overflow-wrap:anywhere]">
            <strong>{ex.motivo}</strong>
            <p className={dica}>{ex.referencia}</p>
          </div>
          <Link className={link} prefetch={false} href={"/contabilidade?"+new URLSearchParams({aba:"distribuir",mes:ex.mes,referencia:ex.referencia})}>
            Abrir {formatarCompetencia(ex.mes)}
          </Link>
        </li>)}
      </ul>
    </details>
  </Card>;
}

function RegrasAtivas({ regras, empresas, desativar }: {
  regras: Regra[]; empresas: Empresa[]; desativar: (regra: Regra) => void;
}) {
  return <Card>
    <details id="regras-ativas" className="scroll-mt-24 p-4 text-[13px]">
      <summary className="cursor-pointer font-semibold">Regras ativas ({regras.length})</summary>
      <p className={dica + " mt-1"}>{regras.length
        ? "Desativar uma regra interrompe a distribuição dos próximos lançamentos e mantém os vínculos anteriores."
        : "As regras salvas para os próximos lançamentos aparecerão aqui."}</p>
      <ul className="mt-2 divide-y divide-contorno">
        {regras.map(r => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex-1 basis-64 [overflow-wrap:anywhere]">
            <strong>{nomeGrupo(r)} · {r.categoria}</strong>
            <p className={dica}>{nomeDaRegra(r, empresas)}</p>
          </div>
          <span className="text-xs font-medium tabular-nums">{quantidade(r.quantidade, "vínculo")}</span>
          <button type="button" className={btnSecundario} aria-haspopup="dialog" onClick={() => desativar(r)}
            aria-label={`Desativar regra de ${nomeGrupo(r)} · ${r.categoria}`}>Desativar</button>
        </li>)}
      </ul>
    </details>
  </Card>;
}

export function DistribuicaoCnpj(props: Props) {
  return <Painel {...props} key={props.painel.versao} />;
}

function Painel(props: Props) {
  const { painel, empresas } = props;
  const { grupos, regras, excecoes } = painel;
  const [busca, setBusca] = useState("");
  const [empreendimento, setEmpreendimento] = useState("");
  const [lote, setLote] = useState("");
  const [destinos, setDestinos] = useState(new Map<string, string>());
  const [dialogo, setDialogo] = useState<Regra | "salvar" | null>(null);
  const opcoes = [...new Set(grupos.map(nomeGrupo))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const termo = normalizar(busca);
  const filtrados = grupos.filter(g => (!empreendimento || nomeGrupo(g) === empreendimento)
    && (!termo || normalizar([g.categoria, nomeGrupo(g), ...g.exemplos].join(" ")).includes(termo)));
  const disponiveis = filtrados.filter(g => !destinos.has(g.id) && g.permitidas.includes(lote));
  const escolhas: Escolha[] = [];
  for (const grupo of grupos) {
    const destino = empresas.find(e => e.id === destinos.get(grupo.id));
    if (destino) escolhas.push({ grupo, destino });
  }
  const n = escolhas.length;
  const ocultos = n - filtrados.filter(g => destinos.has(g.id)).length;
  const faltam = limite - n;
  const totalGeral = total(grupos) + total(excecoes);
  function escolher(lista: Grupo[], empresaId: string) {
    const proximos = new Map(destinos);
    for (const g of lista) {
      if (!empresaId) proximos.delete(g.id);
      else if (g.permitidas.includes(empresaId)) proximos.set(g.id, empresaId);
    }
    if (proximos.size <= limite) setDestinos(proximos);
  }
  return <div className="grid min-w-0 gap-3">
    <Card>
      <div className="grid gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Distribuição por empreendimento e categoria</h2>
            <p className={dica + " mt-1"}>Todas as competências · {quantidade(totalGeral, "pendência")} · Cada título e suas baixas contam juntos.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            {!!excecoes.length && <button type="button" className={link + " text-amber-900"} aria-controls="conferencia-individual"
              onClick={() => abrirSecao("conferencia-individual")}>Conferência individual ({total(excecoes)}) ↓</button>}
            <button type="button" className={link} aria-controls="regras-ativas"
              onClick={() => abrirSecao("regras-ativas")}>Regras ativas ({regras.length}) ↓</button>
          </div>
        </div>
        {grupos.length > 0 ? <>
          <p className="text-[13px]">
            Escolha o CNPJ uma vez por grupo. Ao salvar, o Brisa distribui as pendências do grupo e aplica a regra aos próximos lançamentos.
            {grupos.some(g => g.pelaCategoria) && <span className={dica + " mt-1 block"}>{avisoCategoria}</span>}
          </p>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
            <label className={rotulo}>Empreendimento
              <select className={campo} value={empreendimento} onChange={e => setEmpreendimento(e.target.value)}>
                <option value="">Todos os empreendimentos</option>
                {opcoes.map(nome => <option key={nome} value={nome}>{nome}</option>)}
              </select>
            </label>
            <label className={rotulo}>Buscar
              <input className={campo} type="search" placeholder="Categoria, empreendimento ou exemplo" value={busca} onChange={e => setBusca(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <p role="status" className="font-semibold tabular-nums">{quantidade(filtrados.length, "grupo")} · {quantidade(total(filtrados), "pendência")}</p>
            {(busca || empreendimento) && <button type="button" className={link} onClick={() => { setBusca(""); setEmpreendimento(""); }}>Limpar filtros</button>}
          </div>
        </> : <p className="text-sm font-medium text-oliva-escura">
          {excecoes.length ? "Restam apenas os itens de conferência individual." : "Todos os lançamentos disponíveis já têm empresa."}
        </p>}
      </div>
      {filtrados.length > 1 && <div className="flex flex-wrap items-end gap-3 border-t border-contorno bg-papel px-4 py-3">
        <label className={rotulo + " flex-1 basis-64"}>Usar o mesmo CNPJ nos grupos filtrados sem escolha
          <select className={campo} value={lote} onChange={e => setLote(e.target.value)}>
            <option value="">Escolha a empresa para preencher em lote</option>
            {empresas.map(e => <option key={e.id} value={e.id}>{identificar(e)}</option>)}
          </select>
        </label>
        <button type="button" className={btnSecundario} disabled={!disponiveis.length || disponiveis.length > faltam}
          onClick={() => { escolher(disponiveis, lote); setLote(""); }}>
          {lote ? "Preencher " + quantidade(disponiveis.length, "grupo") : "Preencher em lote"}
        </button>
        {disponiveis.length > faltam && <p role="status" className="basis-full text-xs text-amber-900">
          Salve até {limite} grupos por vez. Use os filtros para reduzir o lote.
        </p>}
      </div>}
      {!filtrados.length && grupos.length > 0 && <p className="border-t border-contorno p-4 text-sm">Nenhum grupo corresponde a esses filtros.</p>}
      <ul className="text-[13px]">
        {filtrados.map(g => {
          const escolhida = destinos.get(g.id);
          const empresa = empresas.find(e => e.id === escolhida);
          return <li key={g.id} className={`grid items-center gap-3 border-t border-contorno px-4 py-3 [overflow-wrap:anywhere] @2xl:grid-cols-[1fr_1fr] @4xl:grid-cols-[minmax(0,1fr)_minmax(11rem,0.55fr)_minmax(15rem,1fr)] ${empresa ? "bg-emerald-50/60" : ""}`}>
            <div>
              <h3 className={"text-xs font-semibold " + (semEmpreendimento(g) ? "text-amber-800" : "text-oliva-escura")}>{nomeGrupo(g)}</h3>
              <p className="mt-0.5 font-semibold">{g.categoria}</p>
              {semEmpreendimento(g) && <p className="mt-1 text-xs text-amber-800">Só para esta categoria sem empreendimento.</p>}
              {!!g.exemplos.length && <details className="mt-1 text-xs">
                <summary className="cursor-pointer font-medium text-tinta-suave">Ver exemplos</summary>
                <ul className="mt-1 grid gap-1">{g.exemplos.map((ref, i) => <li key={i}>{ref}</li>)}</ul>
              </details>}
            </div>
            <div className="tabular-nums">
              <strong>{quantidade(g.quantidade, "pendência")}</strong>
              <p className={dica}>{formatarCompetencia(g.inicio)}{g.fim !== g.inicio && " a " + formatarCompetencia(g.fim)}</p>
            </div>
            <label className={rotulo + " @2xl:col-span-2 @4xl:col-span-1"}>
              <span className="sr-only">CNPJ de {nomeGrupo(g)} · {g.categoria}</span>
              <select className={campo} value={escolhida ?? ""} disabled={!g.permitidas.length || (!escolhida && !faltam)}
                onChange={e => escolher([g], e.target.value)}>
                <option value="">{g.permitidas.length ? "Escolha o CNPJ" : "Sem empresa disponível"}</option>
                {empresas.map(e => <option key={e.id} value={e.id} disabled={!g.permitidas.includes(e.id)}>{identificar(e)}</option>)}
              </select>
              {empresa && <span className="text-oliva-escura">{formatarCnpj(empresa.cnpj)}</span>}
              {g.permitidas.length < empresas.length && <span>O período ou o CNPJ de origem limita os livros disponíveis.</span>}
            </label>
          </li>;
        })}
      </ul>
      {n > 0 && <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-contorno bg-carta p-4 text-[13px] shadow-[0_-4px_16px_#1023260d]">
        <div role="status">
          <strong>{quantidade(n, "grupo")} · {quantidade(total(escolhas.map(x => x.grupo)), "pendência")}</strong>
          <p className={dica}>Escolhas ainda não salvas{ocultos > 0 && " · " + quantidade(ocultos, "grupo") + " fora dos filtros"}{!faltam && " · Limite por envio atingido"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={link} onClick={() => setDestinos(new Map())}>Limpar escolhas</button>
          <button type="button" className={btnPrimario} aria-haspopup="dialog" onClick={() => setDialogo("salvar")}>Revisar e salvar</button>
        </div>
      </div>}
    </Card>
    <Excecoes excecoes={excecoes} />
    <RegrasAtivas regras={regras} empresas={empresas} desativar={setDialogo} />
    {dialogo && <Confirmar {...props} regra={dialogo === "salvar" ? undefined : dialogo} escolhas={escolhas} fechar={() => setDialogo(null)} />}
  </div>;
}
