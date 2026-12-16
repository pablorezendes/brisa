import Link from "next/link";
import { randomUUID } from "node:crypto";
import { EditorCadastro } from "@/components/editor-cadastro";
import { inputBase } from "@/components/ui";
import { PAPEIS_CADASTRO } from "@/lib/fornecedores/servico";
import { salvarPessoaNaTela } from "./actions";

type Dados = {
  id: string;
  nome: string;
  perfil: string;
  cpfCnpj: string | null;
  email?: string | null;
  telefone?: string | null;
  atualizadoEm: string;
};

export function FormularioPessoa({ retorno, pessoa }: { retorno: string; pessoa?: Dados }) {
  return <EditorCadastro
    titulo={pessoa ? "Editar cadastro" : "Nova pessoa ou empresa"}
    descricao="Informe o tipo de cadastro e o nome. O documento ajuda a evitar cadastros repetidos."
    retorno={retorno}
    salvar={salvarPessoaNaTela}
    confirmar={pessoa ? "Salvar alterações" : "Cadastrar"}
  >
    <input type="hidden" name="requestId" value={randomUUID()} />
    {pessoa ? <>
      <input type="hidden" name="id" value={pessoa.id} />
      <input type="hidden" name="atualizadoEm" value={pessoa.atualizadoEm} />
      <input type="hidden" name="perfil" value={pessoa.perfil} />
    </> : <label className="block text-xs font-semibold">
      Tipo de cadastro *
      <select name="perfil" className={inputBase + " mt-1.5 w-full"} required defaultValue="">
        <option value="">Selecione o tipo</option>
        {Object.entries(PAPEIS_CADASTRO).map(([valor, nome]) => <option key={valor} value={valor}>{nome}</option>)}
      </select>
    </label>}
    {!pessoa && <p className="text-xs text-tinta-suave">Para contratos e despesas, use <Link href="/cadastros/locatarios?novo=1" className="font-bold text-oliva-escura underline">Novo inquilino</Link> ou <Link href="/cadastros/fornecedores?novo=1" className="font-bold text-oliva-escura underline">Novo fornecedor</Link>.</p>}
    <label className="block text-xs font-semibold">
      Nome ou razão social *
      <input name="nome" required maxLength={250} defaultValue={pessoa?.nome} className={inputBase + " mt-1.5 w-full"} />
    </label>
    <label className="block text-xs font-semibold">
      CPF ou CNPJ
      <input name="cpfCnpj" inputMode="numeric" maxLength={18} defaultValue={pessoa?.cpfCnpj ?? ""} className={inputBase + " mt-1.5 w-full"} />
    </label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-xs font-semibold">
        E-mail
        <input name="email" type="email" maxLength={200} defaultValue={pessoa?.email ?? ""} className={inputBase + " mt-1.5 w-full"} />
      </label>
      <label className="block text-xs font-semibold">
        Telefone
        <input name="telefone" type="tel" maxLength={40} defaultValue={pessoa?.telefone ?? ""} className={inputBase + " mt-1.5 w-full"} />
      </label>
    </div>
  </EditorCadastro>;
}
