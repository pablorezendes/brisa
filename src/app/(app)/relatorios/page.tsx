import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { navegacaoAcesso } from "@/lib/acesso/politica";
import { destinoDisponivel } from "@/lib/interface/atalhos-operacao";
import { hrefFinanceiroPeriodo } from "@/lib/consultas/rota-financeira";
import { parsePeriodo } from "@/lib/dominio/periodo";
import { Card, PageHeader, SeletorPeriodo } from "@/components/ui";
import Link from "next/link";

export const metadata = { title: "Relatórios — Brisa" };

export default async function RelatoriosPage({ searchParams }: { searchParams: Promise<{ mes?: string; ano?: string; de?: string; ate?: string; indisponivel?: string }> }) {
  await exigirPaginaAcesso("/relatorios");
  const sp = await searchParams;
  const acesso = await acessoAtual();
  const navegacao = navegacaoAcesso(acesso);
  const periodo = parsePeriodo(sp.de, sp.ate);
  const secoes = [
    { href: "/caixa/fluxo", titulo: "Fluxo de caixa", descricao: "Saldo inicial, lançamentos e saldo final por conta. Exporte em PDF ou Excel.", destino: "Abrir fluxo de caixa" },
    { href: "/financeiro/contas-a-pagar", titulo: "Contas a pagar", descricao: "Consulte as despesas por competência e situação.", destino: "Abrir contas a pagar" },
    { href: "/recebimentos", titulo: "Contas a receber", descricao: "Consulte as cobranças por competência e situação.", destino: "Abrir contas a receber" },
    { href: "/executivo", titulo: "Resultado financeiro", descricao: "Recebimentos, despesas e saldo de caixa.", destino: "Abrir painel executivo" },
    { href: "/recebimentos", titulo: "Inadimplência", descricao: "Cobranças vencidas com saldo em aberto.", destino: "Ver vencidas em Contas a receber", filtros: { vencidos: "1" } },
  ].filter(s => destinoDisponivel(navegacao, acesso.perfil, s.href));

  return (
    <div>
      <PageHeader
        titulo="Relatórios"
        descricao="Escolha um relatório ou defina o período antes de abrir."
        acoes={secoes.length > 0 && <SeletorPeriodo base="/relatorios" periodo={periodo} />}
      />
      {secoes.length === 0 ? <Card className="p-5 text-sm">Seu perfil ainda não tem relatórios disponíveis. Solicite acesso ao administrador.</Card>
        : sp.indisponivel === "1" && <p role="status" className="mb-4 text-sm">Seu perfil não tem acesso ao relatório solicitado. Veja as opções disponíveis abaixo.</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {secoes.map(s => (
          <Link key={s.titulo} href={hrefFinanceiroPeriodo(s.href, sp, s.filtros)} prefetch={false} className="group">
            <Card className="h-full px-5 py-4 transition-colors group-hover:border-contorno-forte">
              <h2 className="text-base font-semibold group-hover:underline">{s.titulo}</h2>
              <p className="mt-1.5 text-sm text-tinta-suave">{s.descricao}</p>
              <p className="mt-4 text-sm font-semibold text-oliva-escura">{s.destino} →</p>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
