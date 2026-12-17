import { exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { exigirAcessoComissoes } from "@/lib/autorizacao";
import ComissaoConteudo, { type FiltrosComissao } from "./_conteudo";

export const metadata = { title: "Comissões — Brisa" };
export const dynamic = "force-dynamic";

export default async function ComissoesPage({ searchParams }: { searchParams: Promise<FiltrosComissao> }) {
  await exigirPaginaAcesso("/financeiro/comissoes");
  await exigirAcessoComissoes();
  return <ComissaoConteudo filtros={await searchParams} />;
}
