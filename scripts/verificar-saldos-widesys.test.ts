import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error A versão de @types/node do projeto antecede o SQLite do Node 24.
import { DatabaseSync } from "node:sqlite";
import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it } from "vitest";
import { apurarOperacao, lerBanco } from "./verificar-saldos-widesys";

const pastas: string[] = [];
afterEach(() => {
  for (const pasta of pastas.splice(0)) rmSync(pasta, { recursive: true, force: true });
});

function bancoTeste(ajuste = "") {
  const pasta = mkdtempSync(join(tmpdir(), "brisa-saldos-"));
  pastas.push(pasta);
  const arquivo = join(pasta, "teste.db");
  const db = new DatabaseSync(arquivo);
  try {
    for (const tabela of Prisma.dmmf.datamodel.models) {
      if (!["ImportacaoLegadoLote", "TituloFinanceiroLegado", "MovimentoFinanceiroLegado", "BaixaFinanceiraLegado",
        "RecebimentoWidesysLocal", "LancamentoCaixa", "RecursoGovernado", "CatalogoLegadoRegistro"].includes(tabela.name)) continue;
      const campos = tabela.fields.filter(f => f.kind !== "object").map(f => `"${f.name}"`);
      db.exec(`CREATE TABLE "${tabela.name}" (${campos.join(",")})`);
    }
    // Mesmo ID externo, data e valor nos dois sentidos. O débito inclui outra despesa de R$ 20.
    db.exec(`
      INSERT INTO TituloFinanceiroLegado (id, origem, escopo, legadoId, natureza, statusImportacao, situacaoNormalizada, valorDevido, valorPago, valorAberto)
      VALUES ('p', 'WIDESYS', 'TITULO_PAGAR', '1', 'PAGAR', 'STAGING', 'PARCIAL', 8000, 3000, 5000),
             ('r', 'WIDESYS', 'TITULO_RECEBER', '1', 'RECEBER', 'STAGING', 'PAGO', 3000, 3000, 0);
      INSERT INTO LancamentoCaixa (id, tipo, data, valor, criadoManualBrisa)
      VALUES ('cp', 'SAIDA', '2026-12-15', 3000, 1), ('cr', 'ENTRADA', '2026-12-15', 3000, 1),
             ('outra', 'SAIDA', '2026-12-15', 3000, 1);
      INSERT INTO RecebimentoWidesysLocal (id, tituloId, lancamentoCaixaId, valor, dataPagamento, via, criadoEm,
        valorDevidoOrigemNaBaixa, valorPagoOrigemNaBaixa, valorAbertoOrigemNaBaixa)
      VALUES ('lp', 'p', 'cp', 3000, '2026-12-15', 'PIX', 1000, 8000, 0, 8000),
             ('lr', 'r', 'cr', 3000, '2026-12-15', 'PIX', 1000, 3000, 0, 3000);
      INSERT INTO BaixaFinanceiraLegado (id, origem, escopo, legadoId, tituloEscopo, tituloLegadoId, movimentoLegadoId,
        valor, dataPagamento, forma, importadoEm, statusImportacao)
      VALUES ('bp', 'WIDESYS', 'BAIXA_PAGAR', '2', 'TITULO_PAGAR', '1', '3', 3000, '2026-12-15', 'PIX', 2000, 'STAGING'),
             ('br', 'WIDESYS', 'BAIXA_RECEBER', '2', 'TITULO_RECEBER', '1', '4', 3000, '2026-12-15', 'PIX', 2000, 'STAGING');
      INSERT INTO MovimentoFinanceiroLegado (id, origem, escopo, legadoId, natureza, valor, dataMovimento, importadoEm,
        statusImportacao, contaBancariaLegadoId)
      VALUES ('mp', 'WIDESYS', 'MOVIMENTO', '3', 'SAIDA', -5000, '2026-12-15', 2000, 'STAGING', '7'),
             ('mr', 'WIDESYS', 'MOVIMENTO', '4', 'ENTRADA', 3000, '2026-12-15', 2000, 'STAGING', '8');
      ${ajuste}
    `);
  } finally { db.close(); }
  return arquivo;
}

describe("auditoria do caixa após reimportar títulos baixados no Brisa", () => {
  it("preserva a conferência de uma captura sem baixas locais e ignora o caixa avulso", async () => {
    const leitura = lerBanco(bancoTeste("DELETE FROM RecebimentoWidesysLocal"));
    expect(leitura.dados.caixa).toHaveLength(0);
    const { operacionais, baixasLocais } = await apurarOperacao(leitura);
    expect(operacionais).toEqual(leitura.gravados);
    expect(baixasLocais).toEqual({ espelhadasNoCaixa: 0, semEspelhoConfirmado: 0, titulosComDivergenciaNaOrigem: 0 });
  });

  it("recompõe cada espelho uma vez, inclusive a parte de um débito agrupado, sem alterar o banco", async () => {
    const arquivo = bancoTeste();
    const antes = readFileSync(arquivo);
    const leitura = lerBanco(arquivo);
    expect(leitura.dados.caixa).toHaveLength(2);
    const { operacionais, baixasLocais } = await apurarOperacao(leitura);
    expect(operacionais).toEqual(leitura.gravados);
    expect(baixasLocais).toEqual({ espelhadasNoCaixa: 2, semEspelhoConfirmado: 0, titulosComDivergenciaNaOrigem: 0 });
    expect(readFileSync(arquivo).equals(antes)).toBe(true);
  });

  it.each([
    "UPDATE LancamentoCaixa SET tipo='ENTRADA' WHERE id='cp'",
    "UPDATE LancamentoCaixa SET valor=1000 WHERE id='cp'",
    "UPDATE LancamentoCaixa SET data='2026-12-14' WHERE id='cp'",
    "INSERT INTO RecursoGovernado (tipo, origemId, status) VALUES ('CAIXA', 'cp', 'EXCLUIDO')",
    "UPDATE BaixaFinanceiraLegado SET forma='BOLETO' WHERE id='bp'",
  ])("não declara espelho confirmado sem comprovação de caixa ou baixa (%s)", async ajuste => {
    const { operacionais, baixasLocais } = await apurarOperacao(lerBanco(bancoTeste(ajuste)));
    expect(baixasLocais).toMatchObject({ espelhadasNoCaixa: 1, semEspelhoConfirmado: 1 });
    expect(operacionais.filter(l => l.escopo === "MOVIMENTO")).toMatchObject([
      { valor: -2000, contaBancariaLegadoId: "7" }, { valor: 3000, contaBancariaLegadoId: "8" },
    ]);
  });

  it("identifica pagamento parcial só no Brisa, sem inventar movimento bancário na captura", async () => {
    const arquivo = bancoTeste(`
      DELETE FROM BaixaFinanceiraLegado WHERE id='bp';
      DELETE FROM MovimentoFinanceiroLegado WHERE id='mp';
      UPDATE TituloFinanceiroLegado SET valorPago=0, valorAberto=8000, situacaoNormalizada='PENDENTE' WHERE id='p';
    `);
    const { operacionais, baixasLocais } = await apurarOperacao(lerBanco(arquivo));
    expect(baixasLocais).toEqual({ espelhadasNoCaixa: 1, semEspelhoConfirmado: 1, titulosComDivergenciaNaOrigem: 0 });
    expect(operacionais.find(l => l.escopo === "TITULO_PAGAR")).toMatchObject({ valorPago: 3000, valorAberto: 5000 });
    expect(operacionais.filter(l => l.escopo === "MOVIMENTO")).toMatchObject([{ valor: 3000 }]);
  });
});
