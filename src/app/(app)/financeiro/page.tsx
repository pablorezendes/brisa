import Link from "next/link";
import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { novosDisponiveis } from "@/lib/interface/atalhos-operacao";
import { navegacaoAcesso, pode, podeAbrirRota } from "@/lib/acesso/politica";
import { podeExibirAcao } from "@/components/acao-autorizada";
import { IconeMenu, type IconeMenuNome } from "@/components/icones-menu";
import { btnPrimario, btnSecundario, Dinheiro, Kpi, PageHeader, SeletorMes, Sigilo } from "@/components/ui";
import { operacaoNaRequisicao } from "@/lib/consultas/operacao-na-requisicao";
import { listarUnificados } from "@/lib/consultas/unificacao";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import { hojeISO } from "@/lib/dominio/periodo";
import { mesPadraoConsolidado } from "@/lib/unificacao/executivo-consolidado";
import { chavesRestritasUnificacao } from "@/lib/unificacao/privacidade";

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
  searchParams: Promise<{ mes?: string }>;
}) {
  await exigirPaginaAcesso("/financeiro");
  const [sp, acesso] = await Promise.all([searchParams, acessoAtual()]);
  const podeConsolidar = podeExibirAcao(acesso, {
    permissao: "cadastros.sensiveis",
    perfis: PERFIS_UNIFICACAO,
  });
  const hoje = hojeISO();
  let mes = hoje.slice(0, 7);
  if (sp.mes && RE_MES.test(sp.mes)) {
    mes = sp.mes;
  } else if (podeConsolidar) {
    const operacao = await operacaoNaRequisicao();
    const restritas = pode(acesso, "comissoes.ver") ? new Set<string>() : chavesRestritasUnificacao(operacao.fontes, operacao.decisoes);
    mes = mesPadraoConsolidado(operacao.linhas.filter(linha => !restritas.has(linha.chave)), hoje);
  }
  const abrir = (href: string) => podeAbrirRota(acesso, href.split("?")[0]);
  const permitido = (atalho: Atalho) => abrir(atalho.href)
    && (!atalho.perfis || atalho.perfis.includes(acesso.perfil));
  const [receber, pagar, movimentos] = await Promise.all([
    podeConsolidar ? listarUnificados({ dominio: "RECEBER", mes, porPagina: 1 }) : null,
    podeConsolidar ? listarUnificados({ dominio: "PAGAR", mes, porPagina: 1 }) : null,
    podeConsolidar && abrir("/caixa") ? listarUnificados({ dominio: "MOVIMENTO", mes, porPagina: 1 }) : null,
  ]);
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
        { titulo: "Conferir pagamentos", descricao: "Compare pagamentos e confirmações do banco.", href: "/financeiro/conciliacao", perfis: PERFIS_UNIFICACAO },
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
        descricao="Consulte o mês selecionado ou crie um lançamento."
        acoes={<SeletorMes base="/financeiro" mes={mes} />}
      />

      {podeConsolidar ? (
        <section className={`mb-6 grid gap-4 md:grid-cols-2 ${movimentos ? "min-[1160px]:grid-cols-3" : ""}`} aria-label="Tarefas financeiras">
          {tarefas.filter(tarefa => abrir(tarefa.href)).map(tarefa => {
            const criar = novos.find(item => item.href === tarefa.href + "/novo");
            const caixa = tarefa.href === "/caixa";
            const receber = tarefa.href === "/recebimentos";
            const lista = `${tarefa.href}?mes=${mes}`;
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

      {receber && pagar && (
        <section className="mb-6" aria-labelledby="valores-financeiros">
          <h2 id="valores-financeiros" className="text-base font-bold text-tinta">Valores do mês · {formatarCompetencia(mes)}</h2>
          <div className={`mt-3 grid gap-3 ${movimentos ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
            <Kpi
              rotulo="A receber em aberto"
              valor={<Dinheiro centavos={receber.resumo.aberto} />}
              detalhe={<Sigilo>{receber.resumo.ativos} contas no mês</Sigilo>}
              href={`/recebimentos?mes=${mes}&situacao=aberto`}
              ajuda="Saldo em aberto dos títulos válidos a receber."
            />
            <Kpi
              rotulo="A pagar em aberto"
              valor={<Dinheiro centavos={pagar.resumo.aberto} />}
              detalhe={<Sigilo>{pagar.resumo.ativos} contas no mês</Sigilo>}
              href={`/financeiro/contas-a-pagar?mes=${mes}&situacao=aberto`}
              ajuda="Saldo em aberto dos títulos válidos a pagar."
            />
            {movimentos && <Kpi
              rotulo="Saldo de entradas e saídas"
              valor={<Dinheiro centavos={movimentos.resumo.entradas - movimentos.resumo.saidas} />}
              detalhe="Entradas menos saídas"
              href={abrir("/caixa") ? `/caixa?mes=${mes}` : undefined}
              ajuda="Entradas menos saídas dos movimentos válidos."
            />}
          </div>
          <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-oliva-escura">
            <Link prefetch={false} className="hover:underline" href={`/recebimentos?mes=${mes}&vencidos=1`}>Ver cobranças vencidas →</Link>
            <Link prefetch={false} className="hover:underline" href={`/financeiro/contas-a-pagar?mes=${mes}&vencidos=1`}>Ver despesas vencidas →</Link>
          </div>
        </section>
      )}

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
