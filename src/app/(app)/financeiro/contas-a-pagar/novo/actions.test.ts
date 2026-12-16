import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarSchemaSinteticoDespesas } from "@/lib/despesas/testes-banco";

const runtime = vi.hoisted(() => ({ banco: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({ get prisma() { return runtime.banco; } }));
vi.mock("@/lib/acesso/servidor", () => ({
  exigirPermissaoAcesso: async () => ({ usuarioId: "admin", perfil: "ADMINISTRADOR" }),
  acessoAtual: async () => ({ usuarioId: "admin", perfil: "ADMINISTRADOR", ativo: true, global: true, permissoes: ["unificacao.ver", "cadastros.sensiveis"], regras: [] }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
import { salvarDespesaManual } from "./actions";

let banco: PrismaClient;
let pasta: string;

beforeAll(async () => {
  pasta = mkdtempSync(join(tmpdir(), "brisa-nova-despesa-"));
  banco = new PrismaClient({ datasourceUrl: "file:" + join(pasta, "teste.db").replaceAll("\\", "/") });
  runtime.banco = banco;
  await criarSchemaSinteticoDespesas(banco);
  await banco.usuario.create({ data: { id: "admin", nome: "Teste", usuario: "admin", perfil: "ADMINISTRADOR", senhaHash: "nao-autenticavel" } });
  await banco.empreendimento.createMany({ data: [{ id: "a", nome: "Edifício A" }, { id: "b", nome: "Edifício B" }] });
  await banco.pessoa.create({ data: {
    id: "p1", legadoId: "p1", nome: "Empresa teste", nomeNorm: "EMPRESA TESTE", snapshot: "{}", snapshotHash: "teste",
    papeis: { create: { origem: "WIDESYS", legadoId: "p1", papel: "FORNECEDOR", snapshot: "{}", snapshotHash: "papel" } },
  } });
});

afterAll(async () => {
  await banco?.$disconnect();
  if (pasta) {
    for (const nome of ["teste.db", "teste.db-journal", "teste.db-wal", "teste.db-shm"]) rmSync(join(pasta, nome), { force: true });
    rmdirSync(pasta);
  }
});

function dados() {
  const form = new FormData();
  for (const [campo, valor] of Object.entries({
    fornecedor: "Nome digitado", fornecedorPessoaId: "p1", categoria: "IMPOSTOS", descricao: "Guia de teste",
    valor: "200,20", vencimento: "2026-12-16", empreendimentoId: "RATEIO", modoPagamento: "TOTAL", dataPagamento: "2026-12-16", via: "PIX",
  })) form.set(campo, valor);
  for (const [id, valor] of [["a", "75,10"], ["b", "125,10"]]) {
    form.append("rateioEmpreendimento", id);
    form.append("rateioValor", valor);
  }
  return form;
}

describe("nova conta a pagar", () => {
  it("recusa rateio incompleto e pagamento incompatível com o estado escolhido", async () => {
    const form = dados();
    form.set("modoPagamento", "ABERTO");
    await expect(salvarDespesaManual(randomUUID(), {}, form)).resolves.toHaveProperty("erro");
    form.delete("dataPagamento");
    form.set("valor", "200,19");
    await expect(salvarDespesaManual(randomUUID(), {}, form)).resolves.toMatchObject({ erro: expect.stringContaining("rateio") });
  });

  it("usa o fornecedor cadastrado e registra uma despesa, um pagamento e dois custos mesmo após reenvio", async () => {
    const id = randomUUID();
    const form = dados();
    await expect(salvarDespesaManual(id, {}, form)).rejects.toThrow(/mes=2026-12&registro=BRISA%3APAGAR%3A.*painel=detalhe&ok=/);
    await expect(salvarDespesaManual(id, {}, form)).rejects.toThrow("Nenhum+lan%C3%A7amento+foi+duplicado");
    expect(await banco.despesaDocumento.count()).toBe(1);
    const conta = await banco.despesaDocumento.findFirstOrThrow({ include: { rateios: { orderBy: { ordem: "asc" } } } });
    expect(conta).toMatchObject({ fornecedorPessoaId: "p1", fornecedorNome: "Empresa teste", total: 20020, criadoManualBrisa: true,
      rateios: [{ empreendimentoId: "a", valor: 7510 }, { empreendimentoId: "b", valor: 12510 }] });
    expect(await banco.lancamentoCaixa.findMany()).toMatchObject([{ id: conta.lancamentoCaixaId, tipo: "SAIDA", valor: 20020 }]);
  });
});
