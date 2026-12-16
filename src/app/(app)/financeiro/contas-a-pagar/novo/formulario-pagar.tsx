"use client";

import { useEffect, useId, useRef, useState } from "react";
import { pesquisarFornecedores } from "@/app/(app)/cadastros/fornecedores/actions";
import { EditorCategoriaDespesa } from "@/components/editor-categoria-despesa";
import { FornecedorFormulario } from "@/components/fornecedor-formulario";
import { campoConta, DadosConta, FormularioNovaConta, type AcaoNovaConta } from "@/components/formulario-nova-conta";
import { btnSecundario, Sigilo } from "@/components/ui";
import { LIMITE_RATEIOS, type DespesaEditor } from "@/lib/despesas/tipos";
import { formatarBRL } from "@/lib/dominio/dinheiro";
import { valorLancamento } from "@/lib/dominio/lancamento-manual";
import type { FornecedorResumo } from "@/lib/fornecedores/tipos";

type Props = Pick<DespesaEditor, "categorias" | "contas" | "gerenciaCategorias" | "permiteCadastrarFornecedor" | "permitePagamento"> & {
  acao: AcaoNovaConta; cancelar: string; hoje: string; buscaFornecedor: boolean;
  empreendimentos: { id: string; nome: string }[];
};

const atalho = "text-xs font-semibold text-oliva-escura underline underline-offset-2 hover:text-tinta";

function BuscaFornecedor({ nome, alterar, selecionar, habilitada }: {
  nome: string; alterar: (nome: string) => void; selecionar: (item: FornecedorResumo) => void; habilitada: boolean;
}) {
  const [aberta, setAberta] = useState(false);
  const [resultado, setResultado] = useState<{ termo: string; itens: FornecedorResumo[]; erro?: string }>();
  const termo = nome.trim().slice(0, 120);
  const buscar = habilitada && aberta && termo.length >= 2;
  useEffect(() => {
    if (!buscar) return;
    let cancelado = false;
    const timer = window.setTimeout(async () => {
      try {
        const r = await pesquisarFornecedores({ termo });
        if (!cancelado) setResultado(r.ok ? { termo, itens: r.fornecedores } : { termo, itens: [], erro: r.mensagem });
      } catch {
        if (!cancelado) setResultado({ termo, itens: [], erro: "Busca indisponível. Você ainda pode informar o nome." });
      }
    }, 300);
    return () => { cancelado = true; window.clearTimeout(timer); };
  }, [termo, buscar]);

  return <div className="relative" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setAberta(false); }}>
    <input name="fornecedor" aria-label="Fornecedor" className={campoConta} value={nome} required maxLength={250}
      placeholder={habilitada ? "Digite o nome ou busque pelo CPF/CNPJ" : "Nome do fornecedor"}
      autoComplete="off" onFocus={() => setAberta(true)} onChange={e => { alterar(e.target.value); setAberta(true); }}
      onKeyDown={e => {
        if (e.key === "Escape") setAberta(false);
        if (buscar && (e.key === "Enter" || e.key === "ArrowDown")) {
          e.preventDefault();
          e.currentTarget.parentElement?.querySelector("button")?.focus();
        }
      }} />
    {buscar && <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-44 overflow-y-auto rounded-lg border border-contorno bg-carta text-xs shadow-lg">
      {resultado?.termo !== termo ? <p className="p-2 text-tinta-suave" role="status">Buscando fornecedores…</p>
        : resultado.itens.length ? <>
          <p className="p-2 text-tinta-suave" role="status">Escolha um cadastro para vinculá-lo à conta.</p>
          {resultado.itens.map(item => (
            <button key={item.id} type="button" className="block w-full border-t border-contorno p-2 text-left hover:bg-fundo focus:bg-fundo"
              onMouseDown={e => e.preventDefault()} onClick={() => { setAberta(false); selecionar(item); }}>
              <strong className="block break-words">{item.nome}</strong>
              <span className="text-tinta-suave">{item.cpfCnpj || "Sem CPF/CNPJ"}</span>
            </button>
          ))}
        </> : <p role="status" className="p-2 text-tinta-suave">{resultado.erro || "Nenhum cadastro encontrado. Para usar só nesta conta, informe o nome."}</p>}
    </div>}
  </div>;
}

function Rateio({ empreendimentos, valor }: Pick<Props, "empreendimentos"> & { valor: string }) {
  const [linhas, setLinhas] = useState([{ id: 1, valor: "" }, { id: 2, valor: "" }]);
  const contador = useRef(2);
  const total = valorLancamento(valor.trim());
  const soma = linhas.reduce((acumulado, linha) => acumulado + (valorLancamento(linha.valor.trim()) ?? 0), 0);
  const diferenca = total === null ? null : total - soma;
  return <div className="space-y-3 rounded-xl border border-contorno bg-fundo p-3 sm:col-span-2">
    <p className="text-[13px] text-tinta-suave">Divida o custo. A conta e o pagamento continuam únicos.</p>
    {linhas.map(({ id, valor }, i) => (
      <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.5fr)_auto]" key={id}>
        <label className="min-w-0 text-xs font-semibold">Empreendimento {i + 1}
          <select name="rateioEmpreendimento" required className={campoConta} defaultValue="">
            <option value="" disabled>Selecione</option>
            {empreendimentos.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-xs font-semibold">Valor {i + 1} (R$)
          <input name="rateioValor" inputMode="decimal" className={campoConta} required placeholder="0,00" value={valor}
            onChange={event => setLinhas(linhas.map(linha => linha.id === id ? { id, valor: event.target.value } : linha))} />
        </label>
        {linhas.length > 2 && <button type="button" className="min-h-10 text-xs font-semibold text-erro"
          aria-label={"Remover linha " + (i + 1)} onClick={() => setLinhas(linhas.filter(linha => linha.id !== id))}>Remover</button>}
      </div>
    ))}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className={btnSecundario} disabled={linhas.length >= LIMITE_RATEIOS}
        onClick={() => setLinhas([...linhas, { id: ++contador.current, valor: "" }])}>+ Adicionar empreendimento</button>
      <p role="status" className="text-[13px] font-semibold">{diferenca === null ? "Informe o valor total da despesa."
        : diferenca === 0 ? "Total distribuído" : <>{diferenca > 0 ? "Falta distribuir " : "Excedeu em "}<Sigilo>{formatarBRL(Math.abs(diferenca))}</Sigilo></>}</p>
    </div>
  </div>;
}

export function FormularioPagar({ acao, cancelar, hoje, permitePagamento, contas, empreendimentos, categorias: iniciais,
  gerenciaCategorias, buscaFornecedor, permiteCadastrarFornecedor }: Props) {
  const [valor, setValor] = useState("");
  const [nome, setNome] = useState("");
  const [fornecedor, setFornecedor] = useState<FornecedorResumo>();
  const [cadastro, setCadastro] = useState<"categoria" | "fornecedor" | null>(null);
  const [categorias, setCategorias] = useState(iniciais);
  const [categoria, setCategoria] = useState("");
  const [destino, setDestino] = useState("");
  const [tipoDocumento, setTipoDocumento] = useState("SEM_DOCUMENTO");
  const nota = tipoDocumento === "NOTA_FISCAL";
  const categoriaId = useId();
  const buscaPorDocumento = /^(?:\d{11}|\d{14})$/.test(nome.replace(/[.\s/-]/g, ""));

  function selecionar(item: FornecedorResumo) {
    setFornecedor(item);
    setNome(item.nome);
    setCadastro(null);
  }

  return <FormularioNovaConta tipo="PAGAR" acao={acao} cancelar={cancelar} hoje={hoje} permiteBaixa={permitePagamento}
    valor={valor} contas={contas} suspenso={!!cadastro}>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-sm font-semibold">Fornecedor</span>
          {permiteCadastrarFornecedor && !cadastro && !fornecedor && (
            <button className={atalho} type="button" onClick={() => setCadastro("fornecedor")}>+ Novo fornecedor</button>
          )}
        </div>
        {fornecedor ? <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-oliva/30 bg-oliva/5 p-2">
          <input type="hidden" name="fornecedorPessoaId" value={fornecedor.id} />
          <input type="hidden" name="fornecedor" value={fornecedor.nome} />
          <div className="min-w-0 text-xs"><strong className="block break-words">{fornecedor.nome}</strong>
            <span className="text-tinta-suave">{fornecedor.cpfCnpj || "Cadastro vinculado"}</span>
          </div>
          <button type="button" className={atalho} onClick={() => { setFornecedor(undefined); setNome(""); }}>Trocar</button>
        </div> : <BuscaFornecedor nome={nome} alterar={setNome} selecionar={selecionar} habilitada={buscaFornecedor && !cadastro} />}
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <label htmlFor={categoriaId} className="text-sm font-semibold">Categoria</label>
          {gerenciaCategorias && !cadastro && <button className={atalho} type="button" onClick={() => setCadastro("categoria")}>+ Nova categoria</button>}
        </div>
        <select id={categoriaId} className={campoConta} name="categoria" required value={categoria} onChange={event => setCategoria(event.target.value)}>
          <option value="" disabled>Selecione a categoria</option>
          {categorias.filter(c => c.ativa !== false).map(c => <option key={c.codigo} value={c.codigo}>{c.rotulo}{c.restrita ? " · restrita" : ""}</option>)}
        </select>
        {categorias.find(c => c.codigo === categoria)?.restrita && <p className="mt-1 text-xs text-tinta-suave">Visível apenas ao administrador.</p>}
      </div>
      {cadastro === "fornecedor" && <section className="rounded-xl border border-oliva/25 bg-oliva/5 p-4 sm:col-span-2">
        <h2 className="mb-3 text-sm font-bold">Novo fornecedor</h2>
        <FornecedorFormulario nomeInicial={buscaPorDocumento ? "" : nome} documentoInicial={buscaPorDocumento ? nome : ""}
          aoSalvar={selecionar} aoCancelar={() => setCadastro(null)} />
      </section>}
      {cadastro === "categoria" && <div className="sm:col-span-2">
        <EditorCategoriaDespesa aoCancelar={() => setCadastro(null)}
          aoSalvar={(nova, todas) => { setCategorias(todas); setCategoria(nova.codigo); setCadastro(null); }} />
      </div>}
      <DadosConta tipo="PAGAR" hoje={hoje} valor={valor} aoAlterar={setValor} />
      <label className="min-w-0 text-sm font-semibold sm:col-span-2">Quem assume a despesa?
        <select className={campoConta} name="empreendimentoId" value={destino} onChange={event => setDestino(event.target.value)}>
          <option value="">Administradora</option>
          {empreendimentos.length > 1 && <option value="RATEIO">Dividir entre empreendimentos (rateio)</option>}
          {empreendimentos.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
        </select>
      </label>
      {destino === "RATEIO" && <Rateio empreendimentos={empreendimentos} valor={valor} />}
    </div>
    <details className="rounded-lg border border-contorno p-3">
      <summary className="cursor-pointer text-[13px] font-semibold">Nota fiscal ou outro documento (opcional)</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm">Tipo de documento
          <select className={campoConta} name="tipoDocumento" value={tipoDocumento} onChange={e => setTipoDocumento(e.target.value)}>
            <option value="SEM_DOCUMENTO">Sem documento</option>
            <option value="NOTA_FISCAL">Nota fiscal</option>
            <option value="BOLETO">Boleto</option>
            <option value="GUIA">Guia</option>
            <option value="RECIBO">Recibo</option>
            <option value="OUTRO">Outro</option>
          </select>
        </label>
        {!fornecedor && <label className="min-w-0 text-sm">CPF ou CNPJ do fornecedor<input className={campoConta} name="fornecedorDocumento" maxLength={30} /></label>}
        {tipoDocumento !== "SEM_DOCUMENTO" && <>
          <label className="min-w-0 text-sm">Número do documento<input className={campoConta} name="numero" required={nota} maxLength={100} /></label>
          <label className="min-w-0 text-sm">Data de emissão<input className={campoConta} type="date" name="emissao" required={nota} /></label>
        </>}
      </div>
    </details>
  </FormularioNovaConta>;
}
