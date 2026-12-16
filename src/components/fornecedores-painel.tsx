"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { mudarSituacaoFornecedor } from "@/app/(app)/cadastros/fornecedores/actions";
import type { FornecedorCadastro, ListaFornecedores } from "@/lib/fornecedores/tipos";
import { JanelaCadastro } from "./editor-cadastro";
import { FornecedorFormulario } from "./fornecedor-formulario";
import { btnSecundario } from "./ui";

export function FornecedoresPainel({ lista, abrirNovo, retorno }: { lista: ListaFornecedores; abrirNovo: boolean; retorno: string }) {
  const router = useRouter(); const [edicao, setEditando] = useState<FornecedorCadastro | null>(null);
  const editando = lista.permiteEditar ? (abrirNovo ? "novo" : edicao) : null;
  function fechar() {
    setEditando(null);
    if (abrirNovo) router.replace(retorno, { scroll: false });
  }
  const [ocupado, setOcupado] = useState(false); const [confirmando, setConfirmando] = useState<FornecedorCadastro | null>(null);
  const [mensagem, setMensagem] = useState(""); const [erro, setErro] = useState("");
  async function situacao(p: FornecedorCadastro) {
    if (ocupado) return; setOcupado(true); setErro(""); setMensagem("");
    try { const r = await mudarSituacaoFornecedor({ id: p.id, atualizadoEm: p.atualizadoEm, ativo: !p.ativo }); if (r.ok) { setConfirmando(null); setMensagem(p.ativo ? "Fornecedor inativado. Os lançamentos anteriores foram preservados." : "Fornecedor reativado e disponível para novas despesas."); router.refresh(); } else setErro(r.mensagem); }
    catch { setErro("Não foi possível alterar o cadastro."); } finally { setOcupado(false); }
  }
  return <div className="space-y-4">
    <p className="text-sm text-tinta-suave">{lista.total} fornecedor(es) · página {lista.pagina} de {lista.paginas}</p>
    {editando && <JanelaCadastro
      titulo={editando === "novo" ? "Novo fornecedor" : "Editar fornecedor"}
      descricao="Depois de salvar, você poderá selecionar este fornecedor em Contas a pagar."
      ocupado={ocupado}
      fechar={fechar}
    >
      <div className="janela-financeira-conteudo">
        <FornecedorFormulario
          modoCadastro
          key={editando === "novo" ? "novo" : editando.id}
          inicial={editando === "novo" ? undefined : editando}
          aoOcupar={setOcupado}
          aoCancelar={fechar}
          aoSalvar={() => {
            fechar();
            setErro("");
            setMensagem("Fornecedor pronto para usar em Contas a pagar.");
            if (!abrirNovo) router.refresh();
          }}
        />
      </div>
    </JanelaCadastro>}
    {mensagem && <p role="status" className="rounded-lg border border-oliva/25 bg-oliva/5 p-3 text-sm text-oliva-escura">{mensagem}</p>}
    {erro && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</p>}
    {confirmando && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm"><p className="font-semibold">{confirmando.ativo ? "Inativar" : "Reativar"} {confirmando.nome}?</p><p className="mt-1 text-xs">{confirmando.ativo ? "Ele deixará de aparecer na seleção de novas despesas. Notas, pagamentos e lançamentos existentes serão preservados." : "Ele voltará a aparecer na seleção de novas despesas."}</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" className={btnSecundario} disabled={ocupado} onClick={() => situacao(confirmando)}>{ocupado ? "Atualizando..." : "Confirmar"}</button><button type="button" className={btnSecundario} disabled={ocupado} onClick={() => setConfirmando(null)}>Cancelar</button></div></div>}
    {lista.itens.length ? <div className="overflow-hidden rounded-xl border border-contorno bg-carta"><div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,2fr)_6rem_10rem] gap-4 border-b border-contorno bg-fundo px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-tinta-suave md:grid"><span>Fornecedor / documento</span><span>Contato / origem</span><span>Situação</span><span className="text-right">Ações</span></div><ul className="divide-y divide-contorno">{lista.itens.map(p => <li key={p.id} className="grid min-w-0 gap-3 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_6rem_10rem] md:items-center"><div className="min-w-0"><p className="break-words text-sm font-bold text-tinta">{p.nome}</p><p className="mt-1 text-xs text-tinta-suave">{p.cpfCnpj || "CPF/CNPJ não informado"}</p></div><div className="min-w-0 break-words text-xs text-tinta-suave"><p>{p.email || p.telefone || "Contato não informado"}</p>{p.email && p.telefone && <p className="mt-1">{p.telefone}</p>}<p className="mt-1 text-[10px] font-semibold uppercase tracking-wider">{p.origem === "BRISA" ? "Cadastrado no Brisa" : `Importado · ${p.origem}`}</p></div><div><span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-bold ${p.ativo ? "bg-oliva/10 text-oliva-escura" : "bg-slate-100 text-slate-600"}`}>{p.ativo ? "Ativo" : "Inativo"}</span></div><div className="flex flex-wrap gap-2 md:justify-end">{lista.permiteEditar && p.editavel ? <><button type="button" className="text-xs font-semibold text-oliva-escura underline" disabled={ocupado} onClick={() => { setEditando(p); setConfirmando(null); }}>Editar</button><button type="button" className="text-xs font-semibold text-tinta-suave underline" disabled={ocupado} onClick={() => { setConfirmando(p); setErro(""); }}>{p.ativo ? "Inativar" : "Reativar"}</button></> : p.origem !== "BRISA" ? <Link href={`/cadastros/pessoas/${p.id}`} className="text-xs font-semibold text-oliva-escura underline">Ver cadastro importado</Link> : <span className="text-xs text-tinta-suave">Somente consulta</span>}</div></li>)}</ul></div> : <div className="rounded-xl border border-dashed border-contorno bg-carta p-8 text-center text-sm text-tinta-suave">Nenhum fornecedor encontrado com esses filtros.</div>}
  </div>;
}
