import Link from "next/link";
import { BaixarRelatorio } from "@/components/exportar-financeiro";
import { Card, PageHeader, Kpi, Dinheiro, Sigilo, btnSecundario } from "@/components/ui";
import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { pode } from "@/lib/acesso/politica";
import { formatarDataCurta } from "@/lib/dominio/periodo";
import { consultarFluxo } from "@/lib/relatorios/consulta-fluxo";
import { janelaFluxo, rotuloJanela } from "@/lib/relatorios/fluxo";
import { FiltroFluxo } from "./filtro";

export const metadata = { title: "Fluxo de caixa — Brisa" };
type Parametros = { de?: string; ate?: string; mes?: string; conta?: string; pagina?: string };

export default async function FluxoCaixa({searchParams}: {searchParams: Promise<Parametros>}) {
  await exigirPaginaAcesso("/caixa");
  const acesso = await acessoAtual();
  const p = await searchParams;
  const params = new URLSearchParams();
  for (const k of ["mes","de","ate","conta"] as const) if (p[k]) params.set(k,p[k]);
  if (!p.mes && !p.de && !p.ate) {
    params.set("mes",new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date()).slice(0,7));
  }
  const janela = janelaFluxo(params);
  const f = janela && await consultarFluxo(janela);
  if (!janela || !f) return <>
    <PageHeader titulo="Fluxo de caixa" />
    <Card className="p-5"><p role="alert" className="mb-3">{!janela ? "Confira o mês ou as datas de início e fim." : "Conta indisponível para este relatório."}</p>
      <Link className={btnSecundario} href="/caixa/fluxo">Voltar ao mês atual</Link>
    </Card>
  </>;
  const dias = new URLSearchParams({ de: janela.de, ate: janela.ate });
  const consulta = new URLSearchParams({tipo:"fluxo", ...janela}).toString();
  const paginas = Math.max(1,Math.ceil(f.linhas.length / 50));
  const pagina = Math.min(paginas, Math.max(1,Math.trunc(Number(p.pagina)) || 1));
  const inicio = (pagina-1)*50;
  const href = (n:number) => "/caixa/fluxo?" + params + "&pagina=" + n + "#movimentos";
  return <div className="space-y-5">
    <PageHeader titulo="Fluxo de caixa" descricao="Escolha a conta e o período para acompanhar o saldo após cada lançamento."
      acoes={<Link href={"/caixa?" + dias} className={btnSecundario}>Entradas e saídas</Link>} />
    <Card><FiltroFluxo key={consulta} janela={janela} contas={f.contas} /></Card>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-bold">{f.conta} <span className="font-normal text-tinta-suave">· {rotuloJanela(janela)}</span></h2>
        <p className="text-xs text-tinta-suave">{f.linhas.length} lançamentos por data de caixa. A baixa vinculada já está no movimento.</p>
      </div>
      {pode(acesso, "relatorios.exportar") && <BaixarRelatorio key={consulta} consulta={consulta} />}
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi rotulo="Saldo inicial" valor={<Dinheiro centavos={f.inicial} destaque />} detalhe={"Antes de " + formatarDataCurta(janela.de)}
        ajuda="Saldo cadastrado na origem mais as entradas e menos as saídas anteriores à primeira data, apenas na conta selecionada." />
      <Kpi rotulo="Entradas" valor={<Dinheiro centavos={f.entradas} destaque />} />
      <Kpi rotulo="Saídas" valor={<Dinheiro centavos={-f.saidas || 0} destaque />} />
      <Kpi rotulo="Saldo final" valor={<Dinheiro centavos={f.final} destaque />} detalhe={"Em " + formatarDataCurta(janela.ate)}
        secundario={{rotulo:"Variação", valor:<Dinheiro centavos={f.variacao} />}} />
    </div>
    {f.aviso && <Card className="p-4 text-sm" nivel="atencao">{f.aviso}</Card>}
    {f.semConta > 0 && janela.conta !== "sem" && <p className="text-xs text-tinta-suave">Movimentos sem conta vinculada entram apenas no consolidado. Para consultá-los, escolha “Sem conta vinculada”.</p>}
    <Card className="overflow-hidden">
      <div id="movimentos" className="flex scroll-mt-16 flex-wrap items-center justify-between gap-2 border-b border-contorno p-4">
        <h3 className="font-semibold">Lançamentos</h3>
        {paginas > 1 && <nav className="flex items-center gap-3 text-xs" aria-label="Páginas do fluxo">
          {pagina > 1 && <Link href={href(pagina-1)} prefetch={false} className={btnSecundario}>Anterior</Link>}
          Página {pagina} de {paginas}
          {pagina < paginas && <Link href={href(pagina+1)} prefetch={false} className={btnSecundario}>Próxima</Link>}
        </nav>}
      </div>
      {!f.linhas.length ? <p className="p-5 text-sm text-tinta-suave">Sem lançamentos no período. O saldo permanece igual ao inicial.</p> :
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-slate-50 text-xs text-tinta-suave"><tr>
              {["Data / ID","Origem ou destino","Plano / Documento","Forma / Conta","Tipo","Valor","Saldo"].map((c,i) =>
                <th key={c} className={"px-4 py-3 " + (i >= 5 ? "text-right" : "")}>{c}</th>)}
            </tr></thead>
            <tbody>{f.linhas.slice(inicio,inicio+50).map((m,i) =>
              <tr key={inicio+i} className="border-t border-contorno align-top hover:bg-slate-50">
                <td className="px-4 py-3 whitespace-nowrap">{formatarDataCurta(m.data)}<div className="max-w-28 text-xs whitespace-normal text-tinta-suave [overflow-wrap:anywhere]">{m.id}</div></td>
                <td className="min-w-40 px-4 py-3 font-semibold [overflow-wrap:anywhere]"><Sigilo>{m.pessoa || "—"}</Sigilo></td>
                <td className="min-w-36 px-4 py-3 [overflow-wrap:anywhere]">{m.plano || "—"}<div className="text-xs text-tinta-suave">{m.documento}</div></td>
                <td className="min-w-32 px-4 py-3">{m.forma || "—"}<div className="text-xs text-tinta-suave">{m.conta}</div></td>
                <td className="px-4 py-3">{m.valor < 0 ? "Saída" : "Entrada"}</td>
                <td className="px-4 py-3 text-right whitespace-nowrap"><Dinheiro centavos={m.valor} /></td>
                <td className="px-4 py-3 text-right whitespace-nowrap"><Dinheiro centavos={m.saldo} destaque /></td>
              </tr>)}</tbody>
          </table>
        </div>}
    </Card>
  </div>;
}
