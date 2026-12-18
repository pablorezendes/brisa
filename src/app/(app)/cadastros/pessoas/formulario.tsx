import Link from "next/link";
import { randomUUID } from "node:crypto";
import { EditorCadastro } from "@/components/editor-cadastro";
import { inputBase } from "@/components/ui";
import { PAPEIS_CADASTRO, UFS_BRASIL, type EnderecoPessoa } from "@/lib/fornecedores/servico";
import { salvarPessoaNaTela } from "./actions";

type Dados = EnderecoPessoa & {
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
        E-mail principal
        <input name="email" type="email" maxLength={200} defaultValue={pessoa?.email ?? ""} className={inputBase + " mt-1.5 w-full"} />
      </label>
      <label className="block text-xs font-semibold">
        Telefone
        <input name="telefone" type="tel" maxLength={40} defaultValue={pessoa?.telefone ?? ""} className={inputBase + " mt-1.5 w-full"} />
      </label>
    </div>
    <details open={pessoa?.perfil === "PROPRIETARIO"} className="rounded-lg border border-contorno p-3">
      <summary className="cursor-pointer text-sm font-semibold text-oliva-escura">Endereço para NFS-e</summary>
      <p className="mt-2 text-xs leading-relaxed text-tinta-suave">
        Se esta pessoa receber notas fiscais, informe o CPF ou CNPJ, o e-mail principal e o endereço do tomador. Você pode completar esses dados depois.
      </p>
      <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-3">
        <label className="min-w-0 text-xs font-semibold">
          CEP
          <input name="cep" inputMode="numeric" maxLength={10} placeholder="00000-000" defaultValue={pessoa?.cep ?? ""} className={inputBase + " mt-1.5 w-full"} />
        </label>
        <label className="min-w-0 text-xs font-semibold sm:col-span-2">
          Logradouro
          <input name="endereco" maxLength={255} placeholder="Rua ou avenida" defaultValue={pessoa?.endereco ?? ""} className={inputBase + " mt-1.5 w-full"} />
        </label>
        <label className="min-w-0 text-xs font-semibold">
          Número
          <input name="numeroEndereco" maxLength={60} defaultValue={pessoa?.numeroEndereco ?? ""} className={inputBase + " mt-1.5 w-full"} />
        </label>
        <label className="min-w-0 text-xs font-semibold sm:col-span-2">
          Complemento (opcional)
          <input name="complementoEndereco" maxLength={156} defaultValue={pessoa?.complementoEndereco ?? ""} className={inputBase + " mt-1.5 w-full"} />
        </label>
        <label className="min-w-0 text-xs font-semibold">
          Bairro
          <input name="bairro" maxLength={60} defaultValue={pessoa?.bairro ?? ""} className={inputBase + " mt-1.5 w-full"} />
        </label>
        <label className="min-w-0 text-xs font-semibold">
          Cidade
          <input name="cidade" maxLength={100} defaultValue={pessoa?.cidade ?? ""} className={inputBase + " mt-1.5 w-full"} />
        </label>
        <label className="min-w-0 text-xs font-semibold">
          UF
          <select name="uf" defaultValue={pessoa?.uf ?? ""} className={inputBase + " mt-1.5 w-full"}>
            <option value="">Selecione</option>
            {UFS_BRASIL.map(uf => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </label>
      </div>
    </details>
  </EditorCadastro>;
}
