import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { navegacaoAcesso, pode } from "@/lib/acesso/politica";
import { destinoDisponivel } from "@/lib/interface/atalhos-operacao";
import { hojeISO, parsePeriodo } from "@/lib/dominio/periodo";
import { diasDoMes, mesValido } from "@/lib/relatorios/fluxo";
import { autorizado, catalogo } from "@/lib/relatorios/catalogo";
import { CentralRelatorios } from "@/components/central-relatorios";
import { Card, PageHeader } from "@/components/ui";

export const metadata = { title: "Central de relatórios — Brisa" };

export default async function RelatoriosPage({ searchParams }: { searchParams: Promise<{ mes?: string; ano?: string; de?: string; ate?: string; indisponivel?: string }> }) {
  await exigirPaginaAcesso("/relatorios");
  const sp = await searchParams;
  const acesso = await acessoAtual();
  const navegacao = navegacaoAcesso(acesso);
  const hoje = hojeISO();
  const intervalo = parsePeriodo(sp.de,sp.ate) ?? (mesValido(sp.mes??"") ? diasDoMes(sp.mes!) :
    sp.ano && /^(20\d{2}|2100)$/.test(sp.ano) ? {de:sp.ano+"-01-01",ate:sp.ano+"-12-31"} : diasDoMes(hoje.slice(0,7)));
  const atalhos = [
    { href: "/caixa/fluxo", destino: "Abrir fluxo de caixa" },
    { href: "/financeiro/contas-a-pagar", destino: "Abrir contas a pagar" },
    { href: "/recebimentos", destino: "Abrir contas a receber" },
    { href: "/executivo", destino: "Abrir painel executivo" },
    { href: "/recebimentos", destino: "Ver vencidas em Contas a receber", filtros: { vencidos: "1" } },
  ].filter(s => destinoDisponivel(navegacao, acesso.perfil, s.href));
  const modelos = catalogo.filter(m=>autorizado(acesso,m)).map(({id,titulo,grupo,descricao,modo})=>({id,titulo,grupo,descricao,modo}));
  const exportar = pode(acesso,"relatorios.exportar");
  return (
    <div className="min-w-0">
      <PageHeader titulo="Central de relatórios" descricao={exportar
        ? "Encontre um relatório, confira os dados na tela ou baixe o arquivo em PDF ou Excel."
        : "Escolha um relatório para consultar. A exportação precisa ser liberada pelo administrador."}/>
      {sp.indisponivel === "1" && <p role="status" className="mb-4 text-sm">Seu perfil não tem acesso ao relatório solicitado.</p>}
      {!modelos.length && !atalhos.length ? <Card className="p-5 text-sm">Seu perfil ainda não tem relatórios disponíveis. Solicite acesso ao administrador.</Card> :
        <CentralRelatorios modelos={modelos} exportar={exportar} hoje={hoje} inicio={{de:intervalo.de,ate:intervalo.ate}}
          atalhos={atalhos} mesInicial={sp.mes} />}
    </div>
  );
}
