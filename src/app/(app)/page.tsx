import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { podeAbrirRota } from "@/lib/acesso/politica";
import { hrefFinanceiroPeriodo } from "@/lib/consultas/rota-financeira";
import { redirect } from "next/navigation";

export default async function Home({ searchParams }: { searchParams: Promise<{ mes?: string; ano?: string; de?: string; ate?: string }> }) {
  await exigirPaginaAcesso("/");
  // Atalhos salvos com período ainda apontam para o painel que interpreta os filtros.
  const executivo = hrefFinanceiroPeriodo("/executivo", await searchParams);
  if (executivo === "/executivo" && podeAbrirRota(await acessoAtual(), "/financeiro")) {
    redirect("/financeiro");
  }
  redirect(executivo);
}
