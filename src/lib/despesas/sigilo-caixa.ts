import type { LancamentoCaixa, Prisma } from "@prisma/client";
import { contemComissaoRestrita } from "./sigilo";

/** Lançamentos avulsos ou anteriores à marca de sigilo dos documentos. */
export function movimentoCaixaRestrito(m: Pick<LancamentoCaixa, "descricao" | "categoria" | "cliente" | "local" | "caixaOrigem">): boolean {
  return contemComissaoRestrita([m.descricao, m.categoria, m.cliente, m.local, m.caixaOrigem]);
}

/** O pagamento único não deve revelar a nota reservada por outra tela.
 * Aplica a restrição no SQL, antes de listar, agregar ou editar valores.
 * Não altera a classificação de lançamentos antigos sem vínculo com nota.
 */
export function filtroCaixaDespesasRestritas(perfil: string): Prisma.LancamentoCaixaWhereInput {
  if (perfil === "ADMINISTRADOR") return {};
  return {
    OR: [{ despesaDocumento: { is: null } }, { despesaDocumento: { is: { restrita: false } } }],
    NOT: [
      { recebimentoWidesysLocal: { is: { restrito: true } } },
      { baixaContaReceberContratoLegado: { is: { conta: { restrito: true } } } },
    ],
  };
}
