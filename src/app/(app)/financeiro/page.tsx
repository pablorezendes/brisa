import Link from "next/link";
import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { novosDisponiveis } from "@/lib/interface/atalhos-operacao";
import { navegacaoAcesso, pode, podeAbrirRota } from "@/lib/acesso/politica";
import { podeExibirAcao } from "@/components/acao-autorizada";
import { IconeMenu, type IconeMenuNome } from "@/components/icones-menu";
import { btnPrimario, btnSecundario, Dinheiro, Kpi, PageHeader, SeletorMes, SeletorPeriodo, Sigilo } from "@/components/ui";
import { ResumoCaixa } from "@/components/resumo-caixa";
import { operacaoNaRequisicao } from "@/lib/consultas/operacao-na-requisicao";
import { filtrarOperacaoVisivel, listarUnificados } from "@/lib/consultas/unificacao";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import { hojeISO, parsePeriodoExato } from "@/lib/dominio/periodo";
import { mesPadraoConsolidado } from "@/lib/unificacao/executivo-consolidado";

export const metadata = { title: "Resumo financeiro — Brisa" };
export const dynamic = "force-dynamic";

const RE_MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const PERFIS_UNIFICACAO = ["ADMINISTRADOR", "FINANCEIRO"];

type Atalho = {
  titulo: string;
  descricao: string;
  href: string;
  icone?: IconeMenuNome;
  perfis?: string[];
};

export default async function PaginaFinanceiro({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string; de?: string; ate?: string }>;
}) {
  await exigirPaginaAcesso("/financeiro");
  const [sp, acesso] = await Promise.all([searchParams, acessoAtual()]);
  const podeConsolidar = podeExibirAcao(acesso, {
    permissao: "cadastros.sensiveis",
    perfis: PERFIS_UNIFICACAO,
  });
  const hoje = hojeISO();
  const periodo = podeConsolidar ? parsePeriodoExato(sp.de, sp.ate) : null;
  let mes = hoje.slice(0, 7);
  if (periodo) {
    mes = periodo.ate.slice(0, 7);
  } else if (sp.mes && RE_MES.test(sp.mes)) {
    mes = sp.mes;
  } else if (podeConsolidar) {
    const operacao = await operacaoNaRequisicao();
    mes = mesPadraoConsolidado(filtrarOperacaoVisivel(operacao, acesso.perfil).linhas, hoje);
  }
  const abrir = (href: string) => podeAbrirRota(acesso, href.split("?")[0]);
  const permitido = (atalho: Atalho) => abrir(atalho.href)
    && (!atalho.perfis || atalho.perfis.includes(acesso.perfil));
  const podeVerCaixa = podeConsolidar && abrir("/caixa");
  const filtros: Record<string, string> = periodo ? { de: periodo.de, ate: periodo.ate } : { mes };
  const consulta = new URLSearchParams(filtros).toString();
  const contas = [
    { dominio: "RECEBER", href: "/recebimentos", rotulo: "A receber", liquidado: "Recebido", vencidas: "Ver cobranças vencidas" },
    { dominio: "PAGAR", href: "/financeiro/contas-a-pagar", rotulo: "A pagar", liquidado: "Pago", vencidas: "Ver despesas vencidas" },
  ] as const;
  const titulos = await Promise.all(contas.filter(c => podeConsolidar && abrir(c.href)).map(async conta => {
    const opcoes = { ...filtros, dominio: conta.dominio, porPagina: 1 };
    const [todas, abertas] = await Promise.all([
      listarUnificados(opcoes),
      listarUnificados({ ...opcoes, situacao: "aberto" }),
    ]);
    return { ...conta, lista: `${conta.href}?${consulta}`, resumo: todas.resumo, quantidadeEmAberto: abertas.resumo.ativos };
  }));
  const novos = novosDisponiveis(navegacaoAcesso(acesso), acesso.perfil);
  const tarefas = [
    { titulo: "Contas a receber", descricao: "Registre uma cobrança ou dê baixa em uma conta que já existe.", href: "/recebimentos", icone: "recebimentos", criar: "Nova conta a receber" },
    { titulo: "Contas a pagar", descricao: "Lance uma despesa, registre o pagamento ou divida o custo.", href: "/financeiro/contas-a-pagar", icone: "financeiro", criar: "Nova conta a pagar" },
    { titulo: "Entradas e saídas", descricao: "Use o caixa para valores avulsos. Pagamentos já registrados não precisam ser lançados de novo.", href: "/caixa", icone: "caixa", criar: "Novo movimento" },
  ] as const;
  const ferramentas: { titulo: string; itens: Atalho[] }[] = [
    {
      titulo: "Banco e boletos",
      itens: [
        { titulo: "Boletos", descricao: "Acompanhe boletos já emitidos no Sicoob.", href: `/financeiro/boletos?mes=${mes}` },
        { titulo: "Conciliação bancária", descricao: "Importe o extrato OFX ou confira os retornos de boletos Sicoob.", href: "/financeiro/conciliacao", perfis: PERFIS_UNIFICACAO },
        { titulo: "Contas bancárias", descricao: "Consulte as contas usadas na operação.", href: "/financeiro/contas-bancarias" },
      ],
    },
    {
      titulo: "Documentos",
      itens: [
        { titulo: "Notas de serviço", descricao: "Consulte e acompanhe notas de serviços.", href: "/financeiro/notas-fiscais", perfis: ["ADMINISTRADOR"] },
      ],
    },
  ];
  const gruposVisiveis = ferramentas
    .map(grupo => ({ ...grupo, itens: grupo.itens.filter(permitido) }))
    .filter(grupo => grupo.itens.length > 0);
  return (
    <div>
      <PageHeader
        titulo="Resumo financeiro"
        descricao={periodo ? "Títulos por vencimento e caixa pela data de lançamento." : "Consulte o mês selecionado ou crie um lançamento."}
        acoes={<>
          {abrir("/contabilidade") && <Link href={`/contabilidade?mes=${mes}`} prefetch={false} className={btnSecundario}>
            <IconeMenu nome="contabilidade" tamanho={16} /> Contabilidade
          </Link>}
          {!periodo && <SeletorMes base="/financeiro" mes={mes} />}
          {podeConsolidar && <SeletorPeriodo base="/financeiro" periodo={periodo} diasExatos />}
        </>}
      />

      {podeConsolidar ? (
        <section className={`mb-6 grid gap-4 md:grid-cols-2 ${podeVerCaixa ? "min-[1160px]:grid-cols-3" : ""}`} aria-label="Tarefas financeiras">
          {tarefas.filter(tarefa => abrir(tarefa.href)).map(tarefa => {
            const criar = novos.find(item => item.href === tarefa.href + "/novo");
            const caixa = tarefa.href === "/caixa";
            const receber = tarefa.href === "/recebimentos";
            const lista = `${tarefa.href}?${consulta}`;
            return (
              <article key={tarefa.href} className="flex flex-col rounded-xl border border-contorno bg-carta p-5">
                <h2 className="text-base font-bold">
                  <Link href={lista} prefetch={false} className="flex items-center gap-3 text-oliva-escura hover:underline">
                    <span className="rounded-lg bg-oliva/10 p-2"><IconeMenu nome={tarefa.icone} tamanho={21} /></span>
                    {tarefa.titulo} <span className="ml-auto" aria-hidden="true">→</span>
                  </Link>
                </h2>
                <p className="mb-5 mt-3 flex-1 text-sm leading-relaxed text-tinta-suave">{tarefa.descricao}</p>
                <div className="flex flex-wrap items-center gap-2 min-[1160px]:flex-col min-[1160px]:items-stretch 2xl:flex-row">
                  {criar && <Link prefetch={false} className={btnPrimario} href={caixa ? criar.href + "?mes=" + mes : criar.href + "?" + new URLSearchParams({ voltar: lista })}>{tarefa.criar}</Link>}
                  <Link prefetch={false} className={btnSecundario} href={caixa ? lista : lista + "&situacao=aberto"}>
                    {caixa ? "Ver extrato" : receber && criar && pode(acesso, "caixa.editar") && abrir("/unificacao") ? "Dar baixa" : "Ver em aberto"}
                  </Link>
                </div>
              </article>
            );
          })}
        </section>
      ) : abrir("/carteira") && (
        <Link className={btnPrimario} href={`/carteira?aba=financeiro&mes=${mes}`}>Consultar o financeiro da minha carteira</Link>
      )}

      {titulos.length > 0 && (
        <section className="mb-6" aria-labelledby="valores-financeiros">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="valores-financeiros" className="text-base font-bold text-tinta">
              {periodo ? `Títulos por vencimento · ${periodo.rotulo}` : `Títulos por competência · ${formatarCompetencia(mes)}`}
            </h2>
            {abrir("/executivo") && (
              <Link prefetch={false} className="text-sm font-semibold text-oliva-escura hover:underline" href={`/executivo?${consulta}`}>
                Conferir no Executivo →
              </Link>
            )}
          </div>
          <p className="mt-1 text-xs text-tinta-suave">Os valores pagos e recebidos pertencem aos títulos selecionados, mesmo quando a baixa ocorreu em outra data.</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {titulos.map(({ dominio, rotulo, liquidado, lista, resumo, quantidadeEmAberto }) => (
              <Kpi
                key={dominio}
                rotulo={`${rotulo} em aberto`}
                valor={<Dinheiro centavos={resumo.aberto} />}
                detalhe={<Sigilo>{quantidadeEmAberto} {quantidadeEmAberto === 1 ? "conta" : "contas"} em aberto</Sigilo>}
                href={lista}
                ajuda="Abra a lista para conferir todos os títulos desta seleção, inclusive os quitados."
                grafico={(
                  <dl className="flex flex-wrap gap-x-8 gap-y-2 border-t border-contorno pt-3 text-xs text-tinta-suave">
                    <div className="min-w-0">
                      <dt>Total devido</dt>
                      <dd className="mt-1 text-sm text-tinta"><Sigilo><Dinheiro centavos={resumo.devido} destaque /></Sigilo></dd>
                    </div>
                    <div className="min-w-0">
                      <dt>{liquidado}</dt>
                      <dd className="mt-1 text-sm text-tinta"><Sigilo><Dinheiro centavos={resumo.pago} destaque /></Sigilo></dd>
                    </div>
                  </dl>
                )}
              />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-oliva-escura">
            {titulos.map(({ dominio, lista, vencidas }) => (
              <Link key={dominio} prefetch={false} className="hover:underline" href={`${lista}&vencidos=1`}>{vencidas} →</Link>
            ))}
          </div>
        </section>
      )}

      {podeVerCaixa && <ResumoCaixa mes={mes} periodo={periodo} />}

      {gruposVisiveis.length > 0 && (
        <details className="mb-5 rounded-xl border border-contorno bg-carta">
          <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oliva/30">
            Outras ferramentas
          </summary>
          <div className="grid gap-6 border-t border-contorno p-5 md:grid-cols-2">
            {gruposVisiveis.map(grupo => (
              <section key={grupo.titulo}>
                <h2 className="mb-3 text-xs font-bold text-tinta">{grupo.titulo}</h2>
                <ul className="space-y-3">
                  {grupo.itens.map(item => (
                    <li key={item.href}>
                      <Link href={item.href} className="text-sm font-semibold text-oliva-escura hover:underline">
                        {item.titulo} <span aria-hidden="true">→</span>
                      </Link>
                      <p className="mt-0.5 text-xs leading-relaxed text-tinta-suave">{item.descricao}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </details>
      )}


    </div>
  );
}
