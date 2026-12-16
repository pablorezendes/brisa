import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { pode } from "@/lib/acesso/politica";
import Link from "next/link";
import { ExcluirRegistroLink } from "@/components/excluir-registro-link";
import { OperacaoUnificada, podeAcessarUnificacao, type ParametrosUnificacao } from "@/components/operacao-unificada";
import {
  Ajuda,
  PageHeader,
  Card,
  Badge,
  Kpi,
  btnPrimario,
  btnSecundario,
} from "@/components/ui";
import { NOME_MES_COMPLETO } from "@/lib/dominio/normalizacao";
import { nivelTarefas } from "@/lib/dominio/semaforo";
import {
  contratosParaLista,
  type ContratoComRelacoes,
} from "@/lib/consultas/locacao";
import { badgeStatus } from "./status";

type SearchParams = Promise<ParametrosUnificacao & { todos?: string; erro?: string; visao?: string }>;

export default async function PaginaContratos({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await exigirPaginaAcesso("/contratos");
  const acesso = await acessoAtual();
  const podeCriar = pode(acesso, "contratos.editar") && pode(acesso, "cadastros.sensiveis");
  const sp = await searchParams;
  if (sp.visao !== "locacao" && !sp.todos && !sp.erro && await podeAcessarUnificacao()) {
    return <OperacaoUnificada dominio="CONTRATO" titulo="Contratos" base="/contratos" parametros={sp} acoesCadastro={podeCriar && <Link href="/contratos/novo" className={btnPrimario}>Novo contrato</Link>} nativo={{ href: "/contratos?visao=locacao", rotulo: "Contratos do Brisa" }} />;
  }
  const incluirEncerrados = sp.todos === "1";
  const contratos = await contratosParaLista(incluirEncerrados);

  const hoje = new Date();
  const mesCorrente = hoje.getMonth() + 1;
  const comReajuste = contratos.filter(
    (c) => c.status !== "encerrado" && c.mesReajuste === mesCorrente
  );

  const ativos = contratos.filter((c) => c.status === "ativo");
  const desocupados = ativos.filter((c) => c.locatarioId === null);

  // Agrupa por empreendimento (consulta já vem ordenada por nome)
  const grupos = new Map<string, ContratoComRelacoes[]>();
  for (const c of contratos) {
    const nome = c.unidade.empreendimento.nome;
    const lista = grupos.get(nome) ?? [];
    lista.push(c);
    grupos.set(nome, lista);
  }

  return (
    <div>
      <PageHeader
        titulo="Contratos"
        descricao="Cadastro de locações do Brisa por empreendimento."
        acoes={
          <>
            <Link href="/contratos" className={btnSecundario}>Visão unificada</Link>
            <Link
              href={incluirEncerrados ? "/contratos?visao=locacao" : "/contratos?visao=locacao&todos=1"}
              className={btnSecundario}
            >
              {incluirEncerrados ? "Ocultar encerrados" : "Mostrar encerrados"}
            </Link>
            {podeCriar ? <Link href="/contratos/novo" className={btnPrimario}>
              Novo contrato
            </Link> : null}
          </>
        }
      />

      {sp.erro ? (
        <div className="mb-4 rounded-md border border-erro/25 bg-erro/5 px-4 py-2.5 text-sm text-erro">
          {sp.erro}
        </div>
      ) : null}

      {comReajuste.length > 0 ? (
        <Card className="mb-4 border-ambar/40 bg-ambar/10 p-4">
          <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
            <Badge cor="ambar">Reajuste este mês</Badge>
            <span>
              {comReajuste.length} contrato(s) com reajuste em{" "}
              {NOME_MES_COMPLETO[mesCorrente]}
            </span>
          </div>
          <ul className="text-sm text-tinta">
            {comReajuste.map((c) => (
              <li key={c.id}>
                <Link href={`/contratos/${c.id}`} className="hover:underline">
                  {c.unidade.empreendimento.nome} — {c.unidade.identificacao} —{" "}
                  {c.locatario?.nome ?? "Desocupado"}
                  {c.indiceReajuste ? ` (${c.indiceReajuste})` : ""}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Kpi
          rotulo="Contratos ativos"
          valor={ativos.length}
          ajuda="Contratos cadastrados no Brisa com status ativo."
        />
        <Kpi
          rotulo="Unidades desocupadas"
          valor={desocupados.length}
          detalhe="contratos ativos sem locatário"
          nivel={nivelTarefas(desocupados.length, 5)}
          selo={desocupados.length === 0 ? "tudo alugado" : "sem render"}
          nota={
            desocupados.length > 0
              ? "Unidade vazia não gera cobrança de aluguel. Ao alugar, edite o contrato e vincule o locatário."
              : undefined
          }
          ajuda="Unidades com contrato ativo mas sem locatário — não estão rendendo. Quando alugar, edite o contrato e vincule o novo locatário."
        />
      </div>

      {Array.from(grupos.entries()).map(([nomeEmpreendimento, lista]) => {
        return (
          <Card key={nomeEmpreendimento} className="mb-4">
            <div className="flex items-baseline justify-between px-4 pb-1 pt-3">
              <h2 className="text-sm font-bold tracking-tight">
                {nomeEmpreendimento}
              </h2>
              <span className="text-xs text-tinta-suave">
                {lista.length} contrato(s)
              </span>
            </div>
            <div className="tabela-scroll overflow-x-auto" role="region" aria-label="Tabela com rolagem horizontal" tabIndex={0}>
              <table className="tabela tabela--acoes">
                <thead>
                  <tr>
                    <th>Localização</th>
                    <th>Locatário</th>
                    <th style={{ textAlign: "right" }}>
                      Dia venc.{" "}
                      <Ajuda dica="Dia do mês em que o aluguel vence. Depois dessa data, a cobrança pendente conta dias de atraso nos painéis." />
                    </th>
                    <th>
                      Mês de reajuste{" "}
                      <Ajuda dica="Aniversário anual de correção do aluguel. Quando chega, aplique o índice do contrato e atualize o valor aqui — o sistema avisa, mas não reajusta sozinho." />
                    </th>
                    <th>
                      Status{" "}
                      <Ajuda dica="Situação do cadastro da locação no Brisa." />
                    </th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map((c) => (
                    <tr key={c.id}>
                      <td>{c.unidade.identificacao}</td>
                      <td>
                        {c.locatario ? (
                          c.locatario.nome
                        ) : (
                          <Badge cor="slate">Desocupado</Badge>
                        )}
                      </td>
                      <td className="text-right">{c.diaVencimento ?? "—"}</td>
                      <td>
                        {c.mesReajuste ? NOME_MES_COMPLETO[c.mesReajuste] : "—"}{" "}
                        {c.status !== "encerrado" && c.mesReajuste === mesCorrente ? (
                          <Badge cor="ambar">Reajuste este mês</Badge>
                        ) : null}
                      </td>
                      <td>{badgeStatus(c.status)}</td>
                      <td>
                        <Link
                          href={`/contratos/${c.id}`}
                          className="text-xs font-semibold text-oliva-escura hover:underline"
                        >
                          Detalhe
                        </Link>
                        <ExcluirRegistroLink tipo="CONTRATO" origemId={c.id} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
