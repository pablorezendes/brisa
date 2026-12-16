"use server";

import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { exigirSessao } from "@/lib/auth";
import { normalizar, normalizarCpfCnpj } from "@/lib/dominio/normalizacao";
import { TIPOS_UNIDADE } from "@/lib/consultas/locacao";
import { recursoEstaAtivo } from "@/lib/governanca/filtros";

type Aviso = { ok?: string; erro?: string; editar?: string };

const ROTAS = {
  empreendimentos: "/cadastros/empreendimentos",
  unidades: "/cadastros/unidades",
  locatarios: "/cadastros/locatarios",
} as const;

function campo(formData: FormData, nome: string): string {
  const valor = formData.get(nome);
  return typeof valor === "string" ? valor.trim() : "";
}

function voltar(rota: string, aviso: Aviso): never {
  const params = new URLSearchParams();
  if (aviso.ok) params.set("ok", aviso.ok);
  if (aviso.erro) params.set("erro", aviso.erro);
  if (aviso.editar) params.set("editar", aviso.editar);
  redirect(`${rota}?${params.toString()}`);
}

function erroDeUnicidade(erro: unknown): boolean {
  return Boolean(
    erro &&
      typeof erro === "object" &&
      "code" in erro &&
      (erro as { code?: string }).code === "P2002",
  );
}

function revalidarCadastros(...rotasRelacionadas: string[]) {
  revalidatePath("/cadastros", "layout");
  for (const rota of rotasRelacionadas) revalidatePath(rota);
}

function nomeValido(valor: string, maximo: number): string | null {
  const limpo = valor.replace(/\s+/g, " ").trim();
  return limpo.length > 0 && limpo.length <= maximo ? limpo : null;
}

function campoOpcional(formData: FormData, nome: string, maximo: number): string | null {
  const valor = campo(formData, nome).replace(/\s+/g, " ");
  return valor && valor.length <= maximo ? valor : null;
}

function dadosCobrancaLocatario(formData: FormData): {
  dados: {
    email: string | null;
    telefone: string | null;
    cep: string | null;
    endereco: string | null;
    numeroEndereco: string | null;
    complementoEndereco: string | null;
    bairro: string | null;
    cidade: string | null;
    uf: string | null;
  };
  erro?: string;
} {
  const informado = (nome: string) => campo(formData, nome);
  const email = informado("email").toLowerCase();
  const cep = informado("cep").replace(/\D/g, "");
  const uf = informado("uf").toUpperCase();
  const limites: [string, number, string][] = [
    ["telefone", 30, "telefone"],
    ["endereco", 180, "endereço"],
    ["numeroEndereco", 30, "número do endereço"],
    ["complementoEndereco", 80, "complemento"],
    ["bairro", 100, "bairro"],
    ["cidade", 100, "cidade"],
  ];
  for (const [nome, maximo, rotulo] of limites) {
    if (informado(nome).length > maximo) {
      return { dados: null as never, erro: `O ${rotulo} deve ter até ${maximo} caracteres.` };
    }
  }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { dados: null as never, erro: "Informe um e-mail válido para o boleto." };
  }
  if (cep && cep.length !== 8) {
    return { dados: null as never, erro: "O CEP deve ter 8 dígitos." };
  }
  if (uf && !/^[A-Z]{2}$/.test(uf)) {
    return { dados: null as never, erro: "A UF deve ter duas letras (ex.: BA)." };
  }
  return {
    dados: {
      email: email || null,
      telefone: campoOpcional(formData, "telefone", 30),
      cep: cep || null,
      endereco: campoOpcional(formData, "endereco", 180),
      numeroEndereco: campoOpcional(formData, "numeroEndereco", 30),
      complementoEndereco: campoOpcional(formData, "complementoEndereco", 80),
      bairro: campoOpcional(formData, "bairro", 100),
      cidade: campoOpcional(formData, "cidade", 100),
      uf: uf || null,
    },
  };
}

// ---------------------------------------------------------------------------
// Empreendimentos
// ---------------------------------------------------------------------------

/** Resultado local: validações permanecem no editor, sem perder o nome digitado. */
export async function salvarEmpreendimentoNaTela(formData: FormData): Promise<{ ok?: string; erro?: string }> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  await exigirSessao();
  const id = campo(formData, "id");
  const nomeInformado = nomeValido(campo(formData, "nome"), 120);
  if (!nomeInformado) return { erro: "Informe um nome de empreendimento com até 120 caracteres." };
  if (id) {
    if (!await recursoEstaAtivo(prisma, "EMPREENDIMENTO", id)) return { erro: "Este cadastro foi excluído ou mesclado." };
    if (!await prisma.empreendimento.findUnique({ where: { id } })) return { erro: "Empreendimento não encontrado." };
  }
  try {
    const data = { nome: normalizar(nomeInformado) };
    if (id) await prisma.empreendimento.update({ where: { id }, data });
    else await prisma.empreendimento.create({ data });
  } catch (erro) {
    return { erro: erroDeUnicidade(erro) ? "Já existe um empreendimento com esse nome. Escolha outro nome ou edite o cadastro existente." : "Não foi possível salvar. Tente novamente." };
  }
  revalidarCadastros("/contratos", "/recebimentos", "/paineis/empreendimentos", "/executivo");
  return { ok: id ? "Empreendimento atualizado." : "Empreendimento cadastrado." };
}

export async function criarEmpreendimento(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  const dados = new FormData();
  dados.set("nome", campo(formData, "nome"));
  voltar(ROTAS.empreendimentos, await salvarEmpreendimentoNaTela(dados));
}

export async function atualizarEmpreendimento(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  const id = campo(formData, "id");
  if (!id) {
    await exigirPermissaoAcesso("cadastros.editar", { global: true });
    voltar(ROTAS.empreendimentos, { erro: "Informe um empreendimento válido." });
  }
  const resultado = await salvarEmpreendimentoNaTela(formData);
  voltar(ROTAS.empreendimentos, { ...resultado, ...(resultado.erro ? { editar: id } : {}) });
}

export async function definirStatusEmpreendimento(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  await exigirSessao();
  const id = campo(formData, "id");
  if (!await recursoEstaAtivo(prisma, "EMPREENDIMENTO", id)) voltar(ROTAS.empreendimentos, { erro: "Este cadastro foi excluído ou mesclado." });
  const ativo = campo(formData, "ativo");
  if (!id || (ativo !== "0" && ativo !== "1")) {
    voltar(ROTAS.empreendimentos, { erro: "Solicitação de status inválida." });
  }

  const existente = await prisma.empreendimento.findUnique({
    where: { id },
    include: {
      unidades: {
        where: { ativo: true },
        select: { id: true },
      },
    },
  });
  if (!existente) {
    voltar(ROTAS.empreendimentos, { erro: "Empreendimento não encontrado." });
  }

  const novoStatus = ativo === "1";
  if (!novoStatus && existente.unidades.length > 0) {
    voltar(ROTAS.empreendimentos, {
      erro: "Desative primeiro os imóveis sem uso. Empreendimentos com imóveis ativos precisam permanecer ativos para preservar os vínculos.",
    });
  }
  await prisma.empreendimento.update({ where: { id }, data: { ativo: novoStatus } });
  revalidarCadastros("/contratos", "/paineis/empreendimentos", "/executivo");
  voltar(ROTAS.empreendimentos, {
    ok: novoStatus ? "Empreendimento reativado." : "Empreendimento desativado.",
  });
}

// ---------------------------------------------------------------------------
// Unidades / imóveis
// ---------------------------------------------------------------------------

function tipoUnidadeValido(valor: string): valor is (typeof TIPOS_UNIDADE)[number] {
  return (TIPOS_UNIDADE as readonly string[]).includes(valor);
}

async function validarDadosUnidade(
  formData: FormData,
  empreendimentoAtualId?: string,
  db: Pick<Prisma.TransactionClient, "empreendimento" | "recursoGovernado"> = prisma,
): Promise<
  | { empreendimentoId: string; identificacao: string; tipo: string }
  | { erro: string }
> {
  const empreendimentoId = campo(formData, "empreendimentoId");
  const identificacaoInformada = nomeValido(campo(formData, "identificacao"), 120);
  const tipo = campo(formData, "tipo");
  if (!empreendimentoId) return { erro: "Selecione o empreendimento." };
  if (!identificacaoInformada) {
    return { erro: "Informe uma identificação com até 120 caracteres." };
  }
  if (!tipoUnidadeValido(tipo)) return { erro: "Selecione um tipo de imóvel válido." };

  const empreendimento = await db.empreendimento.findUnique({
    where: { id: empreendimentoId },
    select: { id: true, ativo: true },
  });
  if (!empreendimento) return { erro: "Empreendimento não encontrado." };
  if (!await recursoEstaAtivo(db, "EMPREENDIMENTO", empreendimentoId)) return { erro: "Este empreendimento foi excluído ou mesclado." };
  if (!empreendimento.ativo && empreendimento.id !== empreendimentoAtualId) {
    return { erro: "Selecione um empreendimento ativo para o imóvel." };
  }

  return {
    empreendimentoId,
    identificacao: normalizar(identificacaoInformada),
    tipo,
  };
}

export async function salvarUnidadeNaTela(formData: FormData): Promise<Aviso> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  return formData.has("id") ? atualizarUnidadeValidado(formData) : criarUnidadeValidado(formData);
}

export async function criarUnidade(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  voltar(ROTAS.unidades, await criarUnidadeValidado(formData));
}

export async function atualizarUnidade(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  voltar(ROTAS.unidades, await atualizarUnidadeValidado(formData));
}

async function criarUnidadeValidado(formData: FormData): Promise<Aviso> {
  await exigirSessao();
  const validacao = await validarDadosUnidade(formData);
  if ("erro" in validacao) return { erro: validacao.erro };

  try {
    await prisma.unidade.create({ data: validacao });
  } catch (erro) {
    return {
      erro: erroDeUnicidade(erro)
        ? "Essa identificação já existe no empreendimento selecionado."
        : "Não foi possível cadastrar o imóvel.",
    };
  }

  revalidarCadastros("/contratos", "/paineis/empreendimentos", "/executivo");
  return { ok: "Imóvel cadastrado." };
}

async function atualizarUnidadeValidado(formData: FormData): Promise<Aviso> {
  await exigirSessao();
  const id = campo(formData, "id");
  if (!id) return { erro: "Imóvel não informado." };

  let resultado: { erro: string } | { mudouEmpreendimento: boolean };
  try {
    resultado = await prisma.$transaction(async (tx) => {
      if (!await recursoEstaAtivo(tx, "UNIDADE", id)) {
        return { erro: "Este imóvel foi excluído ou mesclado." };
      }
      const existente = await tx.unidade.findUnique({
        where: { id },
        select: { id: true, empreendimentoId: true },
      });
      if (!existente) return { erro: "Imóvel não encontrado." };

      const validacao = await validarDadosUnidade(formData, existente.empreendimentoId, tx);
      if ("erro" in validacao) return validacao;

      const mudouEmpreendimento = existente.empreendimentoId !== validacao.empreendimentoId;
      await tx.unidade.update({ where: { id }, data: validacao });
      if (mudouEmpreendimento) {
        // Contratos seguem a unidade; recebimentos guardam também o empreendimento.
        // Reclassifica toda a operação, sem recriar títulos nem alterar pagamentos ou taxas.
        await tx.recebimento.updateMany({
          where: { contrato: { unidadeId: id } },
          data: { empreendimentoId: validacao.empreendimentoId },
        });
      }
      return { mudouEmpreendimento };
    });
  } catch (erro) {
    return {
      erro: erroDeUnicidade(erro)
        ? "Essa identificação já existe no empreendimento selecionado."
        : "Não foi possível atualizar o imóvel.",
      editar: id,
    };
  }

  if ("erro" in resultado) return { erro: resultado.erro, editar: id };
  if (resultado.mudouEmpreendimento) {
    // A carteira autorizada e todos os relatórios derivados passam a usar o destino.
    revalidatePath("/", "layout");
  } else {
    revalidarCadastros("/contratos", "/recebimentos", "/paineis/empreendimentos", "/executivo");
  }
  return {
    ok: resultado.mudouEmpreendimento
      ? "Empreendimento alterado. Contratos e recebimentos acompanharam o imóvel, sem duplicação ou alteração de valores."
      : "Imóvel atualizado.",
  };
}

export async function definirStatusUnidade(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  await exigirSessao();
  const id = campo(formData, "id");
  if (!await recursoEstaAtivo(prisma, "UNIDADE", id)) voltar(ROTAS.unidades, { erro: "Este imóvel foi excluído ou mesclado." });
  const ativo = campo(formData, "ativo");
  if (!id || (ativo !== "0" && ativo !== "1")) {
    voltar(ROTAS.unidades, { erro: "Solicitação de status inválida." });
  }

  const existente = await prisma.unidade.findUnique({
    where: { id },
    include: { _count: { select: { contratos: true } } },
  });
  if (!existente) voltar(ROTAS.unidades, { erro: "Imóvel não encontrado." });

  const novoStatus = ativo === "1";
  if (!novoStatus && existente._count.contratos > 0) {
    voltar(ROTAS.unidades, {
      erro: "Este imóvel possui histórico de contratos e não pode ser desativado. Corrija o contrato ou mantenha o cadastro ativo.",
    });
  }
  await prisma.unidade.update({ where: { id }, data: { ativo: novoStatus } });
  revalidarCadastros("/contratos", "/paineis/empreendimentos", "/executivo");
  voltar(ROTAS.unidades, {
    ok: novoStatus ? "Imóvel reativado." : "Imóvel desativado para novos vínculos.",
  });
}

// ---------------------------------------------------------------------------
// Locatários
// ---------------------------------------------------------------------------

function validarCpfCnpj(valor: string): { valor: string | null; erro?: string } {
  const normalizado = normalizarCpfCnpj(valor);
  if (normalizado && normalizado.length !== 11 && normalizado.length !== 14) {
    return { valor: normalizado, erro: "CPF deve ter 11 dígitos e CNPJ, 14 dígitos." };
  }
  return { valor: normalizado };
}

async function cpfJaUsado(cpfCnpj: string, ignorarId?: string): Promise<boolean> {
  const existente = await prisma.locatario.findFirst({
    where: {
      cpfCnpj,
      ...(ignorarId ? { id: { not: ignorarId } } : {}),
    },
    select: { id: true },
  });
  return existente !== null;
}

export async function salvarLocatarioNaTela(formData: FormData): Promise<Aviso> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  return formData.has("id") ? atualizarLocatarioValidado(formData) : criarLocatarioValidado(formData);
}

export async function criarLocatario(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  voltar(ROTAS.locatarios, await criarLocatarioValidado(formData));
}

export async function atualizarLocatario(formData: FormData): Promise<void> {
  await exigirPermissaoAcesso("cadastros.editar", { global: true });
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  voltar(ROTAS.locatarios, await atualizarLocatarioValidado(formData));
}

async function criarLocatarioValidado(formData: FormData): Promise<Aviso> {
  await exigirSessao();
  const nome = nomeValido(campo(formData, "nome"), 160);
  const contato = nomeValido(campo(formData, "contato"), 200);
  const cpf = validarCpfCnpj(campo(formData, "cpfCnpj"));
  const cobranca = dadosCobrancaLocatario(formData);

  if (!nome) {
    return { erro: "Informe o nome do inquilino com até 160 caracteres." };
  }
  if (campo(formData, "contato") && !contato) {
    return { erro: "O contato deve ter até 200 caracteres." };
  }
  if (cpf.erro) return { erro: cpf.erro };
  if (cobranca.erro) return { erro: cobranca.erro };
  if (cpf.valor && (await cpfJaUsado(cpf.valor))) {
    return { erro: "Já existe um inquilino com esse CPF/CNPJ." };
  }

  try {
    await prisma.locatario.create({
      data: {
        nome,
        nomeNorm: normalizar(nome),
        cpfCnpj: cpf.valor,
        contato,
        ...cobranca.dados,
      },
    });
  } catch {
    return { erro: "Não foi possível cadastrar o inquilino." };
  }

  revalidarCadastros("/contratos", "/recebimentos", "/paineis/empreendimentos");
  return { ok: "Inquilino cadastrado." };
}

async function atualizarLocatarioValidado(formData: FormData): Promise<Aviso> {
  await exigirSessao();
  const id = campo(formData, "id");
  if (!await recursoEstaAtivo(prisma, "LOCATARIO", id)) return { erro: "Este inquilino foi excluído ou mesclado." };
  const nome = nomeValido(campo(formData, "nome"), 160);
  const contatoInformado = campo(formData, "contato");
  const contato = nomeValido(contatoInformado, 200);
  const cpf = validarCpfCnpj(campo(formData, "cpfCnpj"));
  const cobranca = dadosCobrancaLocatario(formData);

  if (!id || !nome) {
    return {
      erro: "Informe o inquilino e um nome válido.",
      editar: id || undefined,
    };
  }
  if (contatoInformado && !contato) {
    return { erro: "O contato deve ter até 200 caracteres.", editar: id };
  }
  if (cpf.erro) return { erro: cpf.erro, editar: id };
  if (cobranca.erro) return { erro: cobranca.erro, editar: id };

  const existente = await prisma.locatario.findUnique({ where: { id } });
  if (!existente) return { erro: "Inquilino não encontrado." };
  if (cpf.valor && (await cpfJaUsado(cpf.valor, id))) {
    return {
      erro: "Já existe outro inquilino com esse CPF/CNPJ.",
      editar: id,
    };
  }

  try {
    await prisma.locatario.update({
      where: { id },
      data: {
        nome,
        nomeNorm: normalizar(nome),
        cpfCnpj: cpf.valor,
        contato,
        ...cobranca.dados,
      },
    });
  } catch {
    return {
      erro: "Não foi possível atualizar o inquilino.",
      editar: id,
    };
  }

  revalidarCadastros("/contratos", "/recebimentos", "/paineis/empreendimentos", "/executivo");
  return { ok: "Inquilino atualizado." };
}
