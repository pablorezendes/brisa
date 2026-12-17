import { randomUUID } from "node:crypto";
import Link from "next/link";
import { acessoAtual, exigirPaginaAcesso, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { pode } from "@/lib/acesso/politica";
import { exigirPermissaoFinanceira } from "@/lib/autorizacao";
import { prisma } from "@/lib/db";
import { empreendimentosAtivos } from "@/lib/comissoes/regras";
import { listarContratosParaRecebimento } from "@/lib/consultas/contratos-para-recebimento";
import { hojeISO } from "@/lib/dominio/periodo";
import { voltarParaContas } from "@/lib/interface/retorno-nova-conta";
import { FormularioReceber } from "./formulario-receber";
import { btnSecundario, Card, PageHeader } from "@/components/ui";
import { salvarRecebimentoManual } from "./actions";

export const metadata = { title: "Nova conta a receber — Brisa" };

export default async function PaginaNovaContaReceber({ searchParams }: { searchParams?: Promise<{ voltar?: string | string[] }> } = {}) {
  await exigirPaginaAcesso("/recebimentos/novo");
  await exigirPermissaoAcesso("recebimentos.editar", { global: true });
  await exigirPermissaoFinanceira("CONCILIAR_PAGAMENTOS");
  const permiteReceber = pode(await acessoAtual(), "caixa.editar");
  const [contratos, empreendimentos] = await Promise.all([listarContratosParaRecebimento(prisma), empreendimentosAtivos(prisma)]);
  const cancelar = voltarParaContas("/recebimentos", (await searchParams)?.voltar);

  return (
    <>
      <PageHeader titulo="Nova conta a receber" descricao="Escolha o contrato e informe o valor a cobrar."
        acoes={<Link className={btnSecundario} href={cancelar}>Voltar para contas a receber</Link>} />
      <Card className="max-w-3xl p-5">
        {contratos.length ? (
          <FormularioReceber acao={salvarRecebimentoManual.bind(null, randomUUID())} cancelar={cancelar}
            hoje={hojeISO()} permiteReceber={permiteReceber} contratos={contratos} empreendimentos={empreendimentos} />
        ) : (
          <p className="text-sm text-tinta-suave">Não há contratos vigentes disponíveis para esta cobrança.</p>
        )}
      </Card>
    </>
  );
}
