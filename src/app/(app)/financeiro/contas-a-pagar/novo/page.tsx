import { randomUUID } from "node:crypto";
import { acessoAtual, exigirPaginaAcesso, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { obterEditorDespesa } from "@/lib/despesas/servico";
import { hojeISO } from "@/lib/dominio/periodo";
import Link from "next/link";
import { pode } from "@/lib/acesso/politica";
import { voltarParaContas } from "@/lib/interface/retorno-nova-conta";
import { FormularioPagar } from "./formulario-pagar";
import { btnSecundario, Card, PageHeader } from "@/components/ui";
import { salvarDespesaManual } from "./actions";

const ROTA = "/financeiro/contas-a-pagar";

export const metadata = { title: "Nova conta a pagar — Brisa" };

export default async function PaginaNovaContaPagar({ searchParams }: { searchParams?: Promise<{ voltar?: string | string[] }> } = {}) {
  await exigirPaginaAcesso("/financeiro/contas-a-pagar/novo");
  await exigirPermissaoAcesso("despesas.editar", { global: true });
  const acesso = await acessoAtual();
  const { categorias, empreendimentos, contas, permitePagamento, gerenciaCategorias, permiteCadastrarFornecedor } = await obterEditorDespesa(prisma, {}, { id: acesso.usuarioId });
  const cancelar = voltarParaContas(ROTA, (await searchParams)?.voltar);
  const buscaFornecedor = pode(acesso, "cadastros.ver") && pode(acesso, "cadastros.sensiveis");

  return (
    <>
      <PageHeader titulo="Nova conta a pagar" descricao="Informe a despesa e escolha quem assume o custo."
        acoes={<Link className={btnSecundario} href={cancelar}>Voltar para contas a pagar</Link>} />
      <Card className="max-w-3xl p-5">
        <FormularioPagar acao={salvarDespesaManual.bind(null, randomUUID())} cancelar={cancelar}
          hoje={hojeISO()} permitePagamento={permitePagamento} contas={permitePagamento ? contas : []}
          categorias={categorias} gerenciaCategorias={gerenciaCategorias} buscaFornecedor={buscaFornecedor}
          permiteCadastrarFornecedor={buscaFornecedor && permiteCadastrarFornecedor}
          empreendimentos={empreendimentos.map(({ id, nome }) => ({ id, nome }))} />
      </Card>
    </>
  );
}
