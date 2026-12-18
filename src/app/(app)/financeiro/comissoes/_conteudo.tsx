import Link from "next/link";
import { Card, Dinheiro, PageHeader, Sigilo, btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import { consultarComissoes } from "@/lib/comissoes/consulta";
import { consultarPainelRegras } from "@/lib/comissoes/regras";
import { diasDoMes, mesValido } from "@/lib/relatorios/fluxo";
import { prisma } from "@/lib/db";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import { hojeISO, parsePeriodo } from "@/lib/dominio/periodo";
import { EditorComissoes } from "./editor";
import { HistoricoWidesys } from "./historico";

export type FiltrosComissao = { configurar?: string; mes?: string; ano?: string; de?: string; ate?: string };
const caminho = "/financeiro/comissoes";

function Exportar({ tipo, inicio, fim }: { tipo: "comissoes" | "taxas-comissao" | "historico-comissoes"; inicio: string; fim: string }) {
  const url = "/api/relatorios/central?" + new URLSearchParams({ tipo, de: inicio + "-01", ate: diasDoMes(fim).ate });
  return <div className="flex flex-wrap gap-2">
    <a href={url + "&formato=pdf"} className={btnSecundario}>Exportar PDF</a>
    <a href={url + "&formato=xlsx"} className={btnSecundario}>Exportar Excel</a>
  </div>;
}

function lerMes(valor?: string) {
  if (typeof valor !== "string") return;
  const mes = valor.slice(0, 7);
  return mesValido(mes) ? mes : undefined;
}

export default async function ComissaoConteudo({ filtros }: { filtros: FiltrosComissao }) {
  const mes = lerMes(filtros.mes) ?? hojeISO().slice(0, 7);
  if (filtros.configurar === "1") {
    const painel = await prisma.$transaction(tx => consultarPainelRegras(tx, mes));
    return <>
      <PageHeader titulo="Configurar comissões" descricao="Escolha o mês de início e informe o percentual de cada empreendimento."
        acoes={<Link className={btnSecundario} href={caminho + "?mes=" + mes}>Voltar à apuração</Link>} />
      <EditorComissoes key={mes} painel={painel}>
        <Exportar tipo="taxas-comissao" inicio={mes} fim={mes} />
      </EditorComissoes>
    </>;
  }

  const ano = typeof filtros.ano === "string" && mesValido(filtros.ano + "-01") ? filtros.ano : null;
  const primeiro = lerMes(filtros.de) ?? (ano ? ano + "-01" : mes);
  const ultimo = lerMes(filtros.ate) ?? (ano ? ano + "-12" : primeiro);
  const periodo = parsePeriodo(primeiro + "-01", ultimo + "-01")!;
  const inicio = periodo.meses[0];
  const fim = periodo.meses.at(-1)!;
  const anoAtual = Number(hojeISO().slice(0, 4));
  const anoInicial = Math.min(anoAtual, Math.max(2025, anoAtual - 4));
  const { linhas, semBase, historico } = await prisma.$transaction(tx => consultarComissoes(tx, inicio + "-01", diasDoMes(fim).ate), { timeout: 30000 });
  const totais = linhas.reduce((t, l) => ({
    quantidade: t.quantidade + l.quantidade, base: t.base + l.base, comissao: t.comissao + l.comissao,
  }), { quantidade: 0, base: 0, comissao: 0 });

  return <>
    <PageHeader titulo="Comissões" descricao="Apuração por competência sobre o aluguel efetivamente recebido. Cada título entra uma única vez."
      acoes={<Link className={btnPrimario} href={caminho + "?configurar=1&mes=" + fim}>Configurar comissões</Link>} />
    <Card className="mb-4 flex flex-wrap items-end justify-between gap-4 p-4">
      <form key={inicio + fim} className="flex flex-wrap items-end gap-3 text-xs font-medium">
        <label>De<input required type="month" min="1900-01" max="2100-12" name="de" defaultValue={inicio} className={inputBase + " mt-1 block"} /></label>
        <label>Até<input required type="month" min="1900-01" max="2100-12" name="ate" defaultValue={fim} className={inputBase + " mt-1 block"} /></label>
        <button className={btnPrimario}>Aplicar período</button>
        <Link className={btnSecundario} href={caminho + "?de=" + anoInicial + "-01&ate=" + anoAtual + "-12#historico"}>
          Histórico Widesys · {anoInicial} a {anoAtual}
        </Link>
      </form>
      <Exportar tipo="comissoes" inicio={inicio} fim={fim} />
    </Card>
    {inicio !== primeiro || fim !== ultimo ? <p role="status" className="mb-3 text-sm text-tinta-suave">
      Período ajustado para {formatarCompetencia(inicio)} a {formatarCompetencia(fim)}. A consulta aceita até 60 meses em ordem cronológica.
    </p> : null}
    <div className="mb-4 grid gap-3 sm:grid-cols-3">
      <Card className="p-4"><p className="text-xs text-tinta-suave">Aluguéis com base identificada</p>
        <p className="mt-2 text-xl font-semibold">{totais.quantidade}</p></Card>
      <Card className="p-4"><p className="text-xs text-tinta-suave">Aluguel recebido · base líquida</p>
        <p className="mt-2 text-xl font-semibold"><Sigilo><Dinheiro centavos={totais.base} /></Sigilo></p></Card>
      <Card className="p-4"><p className="text-xs text-tinta-suave">Comissão apurada</p>
        <p className="mt-2 text-xl font-semibold text-oliva"><Sigilo><Dinheiro centavos={totais.comissao} /></Sigilo></p></Card>
    </div>
    {historico && <section id="historico" className="mb-4 scroll-mt-20">
      <HistoricoWidesys key={inicio + fim} {...historico} />
      <div className="mt-2 flex flex-wrap items-center justify-end gap-3 text-xs text-tinta-suave">
        Detalhamento do Widesys por título
        <Exportar tipo="historico-comissoes" inicio={inicio} fim={fim} />
      </div>
    </section>}
    <Card>
      <div className="p-5">
        <h2 className="text-base font-semibold">Apuração por empreendimento</h2>
        <p className="mt-1 text-xs leading-relaxed text-tinta-suave">A base do Widesys exclui IPTU, condomínio, demais repasses, juros e multa. A taxa vem do Brisa por empreendimento e competência. A apuração não movimenta o caixa.</p>
      </div>
      {linhas.length > 0 ? <div className="overflow-x-auto" role="region" aria-label="Apuração por empreendimento" tabIndex={0}>
        <table className="tabela w-full">
          <thead><tr><th>Competência</th><th>Empreendimento</th><th className="text-right">Aluguéis</th>
            <th className="text-right">Recebido</th><th className="text-right">Base líquida</th><th className="text-right">Comissão</th></tr></thead>
          <tbody>{linhas.map(l => <tr key={l.mes + l.empreendimento}>
            <td>{formatarCompetencia(l.mes)}</td><td className="font-semibold">{l.empreendimento}</td><td className="text-right">{l.quantidade}</td>
            <td className="text-right"><Sigilo><Dinheiro centavos={l.recebido} /></Sigilo></td>
            <td className="text-right"><Sigilo><Dinheiro centavos={l.base} /></Sigilo></td>
            <td className="text-right"><Sigilo><Dinheiro centavos={l.comissao} destaque /></Sigilo></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="border-t border-contorno px-5 py-4 text-sm font-medium">Nenhum aluguel recebido com base de cálculo identificada neste período.</p>}
      <div className="space-y-2 border-t border-contorno p-5 text-sm leading-relaxed text-tinta-suave">
        {semBase > 0 && <p><strong className="text-tinta">{semBase} {semBase === 1 ? "recebimento" : "recebimentos"} fora do cálculo.</strong> Inclui pendências do histórico e cobranças do Brisa sem base de aluguel.</p>}
        <p>Para novos aluguéis em contratos do Widesys, use <Link className="font-semibold text-oliva underline" href="/recebimentos/novo">Nova conta a receber</Link>, marque “Esta cobrança inclui aluguel” e selecione o empreendimento.</p>
      </div>
    </Card>
  </>;
}
