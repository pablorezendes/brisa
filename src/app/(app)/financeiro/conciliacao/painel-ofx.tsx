import Link from "next/link";
import { BotaoUnificacao } from "@/components/botao-unificacao";
import { btnPrimario, btnSecundario, Card, Dinheiro, inputBase, Kpi, Selo, Sigilo } from "@/components/ui";
import { prisma } from "@/lib/db";
import type { PoliticaAcesso } from "@/lib/acesso/politica";
import { formatarDataCurta as dataBR } from "@/lib/dominio/periodo";
import { ErroOfx } from "@/lib/ofx/parser";
import { consultarOfx } from "@/lib/ofx/servico";
import { ArquivoOfx } from "./arquivo-ofx";
import { enviarOfx, confirmarOfx } from "./actions";

type Parametros = { extrato?: string; filtro?: string; pagina?: string };
type Painel = Awaited<ReturnType<typeof consultarOfx>>;
const base = "/financeiro/conciliacao";
const rotuloConta = (c: Painel["contas"][number]) => `${c.apelido} · Ag. ${c.agencia} · ${c.numero}`;
const estados = {
  sugestao: "Sugestão", escolher: "Comparar", semPar: "Sem par",
  conciliado: "Conciliado", revisar: "Movimento alterado",
};
const filtros = ["pendentes", "conciliados", "todos"] as const;

export async function PainelOfx({ acesso, parametros }: { acesso: PoliticaAcesso; parametros: Parametros }) {
  let dados: Painel;
  try {
    dados = await consultarOfx(prisma, acesso, parametros.extrato);
  } catch (erro) {
    if (!(erro instanceof ErroOfx)) throw erro;
    return <Card className="p-5"><p role="alert">{erro.message}</p><Link className={btnSecundario} href={base}>Voltar aos extratos</Link></Card>;
  }
  return <Extrato dados={dados} parametros={parametros} administrador={acesso.perfil === "ADMINISTRADOR"} />;
}

export function Extrato({ dados, parametros, administrador }: {
  dados: Painel; parametros: Parametros; administrador: boolean;
}) {
  const { contas, extratos, extrato, linhas, semVinculo } = dados;
  const totais = linhas.reduce((s, l) => {
    if (l.valor > 0) s.entradas += l.valor;
    else s.saidas -= l.valor;
    if (l.estado === "conciliado") s.conciliados++;
    return s;
  }, { entradas: 0, saidas: 0, conciliados: 0 });
  const pendentes = linhas.length - totais.conciliados;
  const filtro = filtros.find(f => f === parametros.filtro) ?? (pendentes ? "pendentes" : "todos");
  const visiveis = linhas.filter(l => filtro === "todos" || (l.estado === "conciliado") === (filtro === "conciliados"));
  const paginas = Math.max(1, Math.ceil(visiveis.length / 25));
  const pagina = Math.max(1, Math.min(paginas, Math.floor(Number(parametros.pagina)) || 1));
  const link = (f: string, pag = 1) => `${base}?aba=extrato&extrato=${extrato?.id}&filtro=${f}&pagina=${pag}#movimentos`;
  return <div className="space-y-5">
    <Card className="p-5">
      <h2 className="text-base font-bold text-tinta">Importar extrato bancário</h2>
      <p className="mt-1 text-xs leading-relaxed text-tinta-suave">
        No banco, exporte o extrato da conta em OFX. O arquivo serve para conferência. Importar e conciliar mantém o caixa e as baixas como estão.
      </p>
      {contas.length ? <form action={enviarOfx} className="mt-4 grid min-w-0 items-end gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_auto]">
        <label className="min-w-0 text-xs font-semibold">Conta do extrato
          <select name="contaId" required defaultValue={extrato?.conta.ativa ? extrato.conta.id : ""} className={`${inputBase} mt-1 w-full`}>
            <option value="" disabled>Escolha a conta</option>
            {contas.map(c => <option key={c.id} value={c.id}>{rotuloConta(c)}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-xs font-semibold">Arquivo .ofx <ArquivoOfx /></label>
        <BotaoUnificacao className={btnPrimario}>Importar e comparar</BotaoUnificacao>
      </form> : <Link href="/financeiro/contas-bancarias" className={btnSecundario}>Cadastrar uma conta bancária</Link>}
      <p className="mt-2 text-[11px] text-tinta-suave">Uma conta em reais por arquivo, até 800 KB e 2.000 movimentos. Transações já importadas mantêm os vínculos.</p>
    </Card>

    {!administrador && <p className="text-xs text-tinta-suave">Sua visão mostra apenas correspondências exatas com lançamentos autorizados. O administrador pode conferir o extrato completo e as demais pendências.</p>}

    {extratos.length > 0 && <form method="get" action={base} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="aba" value="extrato" />
      <label className="min-w-0 flex-1 text-xs font-semibold">Extratos importados
        <select name="extrato" key={extrato?.id} defaultValue={extrato?.id} className={`${inputBase} mt-1 w-full`}>
          {extratos.map(e => <option key={e.id} value={e.id}>{e.conta.apelido} · {dataBR(e.de)} a {dataBR(e.ate)} · Importado em {e.criadoEm.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}</option>)}
        </select>
      </label>
      <button className={btnSecundario}>Abrir extrato</button>
    </form>}
    {!extrato ? <Card className="p-6">
      <h2 className="text-sm font-semibold">{parametros.extrato ? "Extrato não encontrado" : "Como conferir"}</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-tinta-suave">
        <li>Escolha a conta e importe o OFX baixado do banco.</li>
        <li>Compare o histórico, a data e o valor de cada linha. Se corresponder ao mesmo movimento, clique em <strong>Conciliar</strong>.</li>
        <li>Quando faltar um lançamento, confira primeiro a conta a pagar ou a receber antes de registrar uma baixa.</li>
      </ol>
    </Card> : <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi rotulo={administrador ? "Entradas do extrato" : "Entradas visíveis"} valor={<Dinheiro centavos={totais.entradas} />} />
        <Kpi rotulo={administrador ? "Saídas do extrato" : "Saídas visíveis"} valor={<Dinheiro centavos={totais.saidas} />} />
        <Kpi rotulo="Conciliados" valor={totais.conciliados} detalhe={`de ${linhas.length} movimentos visíveis`} nivel="otimo" />
        <Kpi rotulo="Pendentes" valor={pendentes} nivel={pendentes ? "atencao" : "otimo"} />
      </div>
      <Card>
        <div id="movimentos" className="flex scroll-mt-20 flex-wrap items-center justify-between gap-3 border-b border-contorno p-4">
          <div><h2 className="font-bold text-tinta">{rotuloConta(extrato.conta)}</h2>
            <p className="mt-1 text-xs text-tinta-suave">Mesmo valor e sentido. Confira datas e descrições antes de vincular.</p>
          </div>
          <nav aria-label="Situação do extrato" className="flex flex-wrap gap-2">
            {filtros.map(f => <Link key={f} prefetch={false} href={link(f)} aria-current={filtro === f ? "page" : undefined}
              className={`rounded-full border px-3 py-2 text-xs font-semibold capitalize ${filtro === f ? "border-oliva bg-oliva/10 text-oliva-escura" : "border-contorno text-tinta-suave"}`}>{f}</Link>)}
          </nav>
        </div>
        {visiveis.length === 0 && <p className="p-6 text-sm text-tinta-suave">{filtro === "pendentes" ? "Não há pendências visíveis neste extrato." : "Nenhuma movimentação visível neste filtro."}</p>}
        {visiveis.slice((pagina - 1) * 25, pagina * 25).map(l => {
          const comum = <>
            <input type="hidden" name="extrato" value={extrato.id} />
            <input type="hidden" name="linha" value={l.id} />
            <input type="hidden" name="versao" value={l.versao} />
            <input type="hidden" name="filtro" value={filtro} />
            <input type="hidden" name="pagina" value={pagina} />
          </>;
          const conciliado = l.estado === "conciliado";
          return <article key={l.id} className="grid min-w-0 gap-3 border-b border-contorno p-4 text-sm last:border-0 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-tinta-suave">Banco · {dataBR(l.data)}</span>
                <Selo nivel={conciliado ? "otimo" : l.estado === "sugestao" ? "info" : "atencao"}>{estados[l.estado]}</Selo>
              </div>
              <p className="mt-1 break-words font-semibold">{l.descricao}</p>
              <span className="text-xs text-tinta-suave">{l.valor > 0 ? "Entrada" : "Saída"} · </span><Sigilo><Dinheiro centavos={l.valor} destaque /></Sigilo>
            </div>
            {conciliado || l.estado === "revisar" ? <div className="min-w-0 self-center">
              <p className="break-words text-xs">{conciliado ? "No caixa" : "O movimento mudou ou deixou de estar disponível. Confira o vínculo"} · {l.vinculado ?? "Indisponível"}</p>
              <details className="mt-2 text-xs"><summary className="cursor-pointer font-semibold text-oliva-escura">Desfazer conciliação</summary>
                <form action={confirmarOfx} className="mt-2 flex flex-wrap items-center gap-2">{comum}
                  <input type="hidden" name="acao" value="DESFAZER" />
                  Somente o vínculo será removido.
                  <BotaoUnificacao className={btnSecundario}>Confirmar desvínculo</BotaoUnificacao>
                </form>
              </details>
            </div> : l.opcoes.length && extrato.conta.ativa ? <form action={confirmarOfx} className="min-w-0 space-y-2">
              {comum}<input type="hidden" name="acao" value="CONCILIAR" />
              <fieldset className="min-w-0 space-y-1">
                <legend className="text-xs text-tinta-suave">{l.estado === "sugestao" ? "No caixa · mesma conta, data e valor"
                  : l.opcoes.length === 1 && !l.opcoes[0].semConta && l.data === l.opcoes[0].data
                    ? "Mais de uma linha do banco corresponde a este movimento. Confira qual delas vincular."
                    : "Escolha o movimento no caixa · até 7 dias de diferença"}</legend>
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {l.opcoes.map(m => <label key={m.assinatura} className="flex cursor-pointer items-start gap-2 rounded-lg bg-slate-50 p-2 text-xs">
                    <input type="radio" required name="assinatura" value={m.assinatura} defaultChecked={l.estado === "sugestao"} className="mt-0.5 accent-oliva" />
                    <span className="min-w-0 flex-1 break-words">{dataBR(m.data)} · {m.descricao} {m.semConta && <strong>· Sem conta informada</strong>}</span>
                    <Sigilo><Dinheiro centavos={l.valor} /></Sigilo>
                  </label>)}
                </div>
              </fieldset>
              {l.opcoes.some(m => m.semConta) && <label className="block text-xs"><input type="checkbox" name="confirmarConta" /> Se o lançamento não tiver conta, confirmo que ele pertence a esta conta.</label>}
              <BotaoUnificacao className={btnPrimario}>Conciliar</BotaoUnificacao>
            </form> : <div className="self-center text-xs leading-relaxed text-tinta-suave">
              {extrato.conta.ativa ? <>Nenhum movimento livre com mesmo valor e sentido em até sete dias. Confira as baixas antes de lançar.
                <div className="mt-2 flex flex-wrap gap-4 font-semibold text-oliva-escura underline">
                  <Link prefetch={false} href={`/caixa?de=${l.data}&ate=${l.data}`}>Ver caixa do dia</Link>
                  {administrador && (l.valor > 0
                    ? <Link prefetch={false} href="/recebimentos">Ver contas a receber</Link>
                    : <Link prefetch={false} href="/financeiro/contas-a-pagar">Ver contas a pagar</Link>)}
                </div></> : "Conta inativa."}
            </div>}
          </article>;
        })}
        {paginas > 1 && <div className="flex items-center justify-end gap-3 p-4 text-xs">
          {pagina > 1 && <Link href={link(filtro, pagina - 1)} className={btnSecundario}>Anterior</Link>}
          Página {pagina} de {paginas}
          {pagina < paginas && <Link href={link(filtro, pagina + 1)} className={btnSecundario}>Próxima</Link>}
        </div>}
      </Card>
      {semVinculo.length > 0 && <details className="rounded-xl border border-contorno bg-white p-4 text-xs">
        <summary className="cursor-pointer font-semibold">Caixa desta conta sem vínculo bancário ({semVinculo.length})</summary>
        <p className="my-2 text-tinta-suave">Movimentos identificados nesta conta entre {dataBR(extrato.de)} e {dataBR(extrato.ate)}. Confira se estão em outro extrato ou aguardam compensação.</p>
        <ul className="max-h-64 overflow-auto">{semVinculo.map(m => <li key={m.chave} className="flex justify-between gap-3 border-t border-contorno py-2"><span className="min-w-0 break-words">{dataBR(m.data)} · {m.descricao}</span><Sigilo><Dinheiro centavos={m.valor} /></Sigilo></li>)}</ul>
      </details>}
    </>}
  </div>;
}
