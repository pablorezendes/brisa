"use server";

import { revalidatePath } from "next/cache";
import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { PAPEIS_CADASTRO, salvarPessoaBrisa } from "@/lib/fornecedores/servico";
import { ErroFornecedor } from "@/lib/fornecedores/tipos";

export async function salvarPessoaNaTela(dados: FormData) {
  const acesso = await exigirPermissaoAcesso("cadastros.editar", { global: true });
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  const campo = (nome: string) => {
    const valor = dados.get(nome);
    return typeof valor === "string" ? valor.trim() : "";
  };
  const perfil = campo("perfil");
  const id = campo("id") || undefined;
  if (!Object.hasOwn(PAPEIS_CADASTRO, perfil) && !(id && perfil === "FORNECEDOR")) return { erro: "Escolha o tipo de cadastro." };
  try {
    const pessoa = await salvarPessoaBrisa(prisma, {
      requestId: campo("requestId"), id, atualizadoEm: campo("atualizadoEm"),
      nome: campo("nome"), cpfCnpj: campo("cpfCnpj"),
      email: campo("email"), telefone: campo("telefone"),
      enderecoFiscal: dados.has("cep") ? {
        cep: campo("cep"), endereco: campo("endereco"), numeroEndereco: campo("numeroEndereco"),
        complementoEndereco: campo("complementoEndereco"), bairro: campo("bairro"),
        cidade: campo("cidade"), uf: campo("uf"),
      } : undefined,
    }, { id: acesso.usuarioId }, perfil);
    revalidatePath("/cadastros/pessoas", "layout");
    revalidatePath("/cadastros/fornecedores");
    return { ok: id ? "Cadastro atualizado." : "Cadastro criado.", pessoaId: pessoa.id };
  } catch (erro) {
    if (erro instanceof ErroFornecedor) {
      if (erro.codigo === "DOCUMENTO_EXISTENTE" && erro.existentes.length) {
        return { erro: "Já existe uma pessoa ou empresa com esse CPF ou CNPJ. Busque o documento na lista para abrir o cadastro." };
      }
      return { erro: erro.message };
    }
    return { erro: "Não foi possível salvar o cadastro. Confira os dados e tente novamente." };
  }
}
