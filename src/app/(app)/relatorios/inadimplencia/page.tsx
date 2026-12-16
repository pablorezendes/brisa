import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { navegacaoAcesso } from "@/lib/acesso/politica";
import { destinoDisponivel } from "@/lib/interface/atalhos-operacao";
import { hrefFinanceiroPeriodo } from "@/lib/consultas/rota-financeira";
import { redirect } from "next/navigation";

export default async function InadimplenciaPage({ searchParams }: { searchParams: Promise<{ mes?: string; ano?: string; de?: string; ate?: string }> }) {
  await exigirPaginaAcesso("/relatorios/inadimplencia");
  const acesso = await acessoAtual();
  if (!destinoDisponivel(navegacaoAcesso(acesso), acesso.perfil, "/recebimentos")) {
    redirect(hrefFinanceiroPeriodo("/relatorios", await searchParams, { indisponivel: "1" }));
  }
  redirect(hrefFinanceiroPeriodo("/recebimentos", await searchParams, { vencidos: "1" }));
}
