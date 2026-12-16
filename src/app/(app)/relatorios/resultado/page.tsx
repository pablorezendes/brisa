import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { podeAbrirRota } from "@/lib/acesso/politica";
import { hrefFinanceiroPeriodo } from "@/lib/consultas/rota-financeira";
import { redirect } from "next/navigation";

export default async function ResultadoPage({ searchParams }: { searchParams: Promise<{ mes?: string; ano?: string; de?: string; ate?: string }> }) {
  await exigirPaginaAcesso("/relatorios/resultado");
  if (!podeAbrirRota(await acessoAtual(), "/executivo")) {
    redirect(hrefFinanceiroPeriodo("/relatorios", await searchParams, { indisponivel: "1" }));
  }
  redirect(hrefFinanceiroPeriodo("/executivo", await searchParams));
}
