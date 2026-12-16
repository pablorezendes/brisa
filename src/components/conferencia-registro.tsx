import { podePagarWidesys } from "@/lib/pagamentos-widesys/regras";
import { PagamentoWidesys } from "./pagamento-widesys";
import { acessoAtual, exigirPaginaAcesso, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ExcluirUnificadoLink } from "@/components/excluir-registro-link";
import { notFound } from "next/navigation";
import { Card, Dinheiro, PageHeader, Sigilo, btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import { EstadoUnificado, OrigensUnificadas, dataUnificada, exigirPerfilUnificacao, hrefUnificacao, motivoUnificacao, type ParametrosUnificacao } from "@/components/unificacao-apresentacao";
import { detalheUnificado } from "@/lib/consultas/unificacao";
import { ROTULOS_DOMINIO, type CampoFonte, type FonteUnificacao, type LinhaUnificada } from "@/lib/unificacao/tipos";
import { origensDoRegistro } from "@/lib/unificacao/origens";
import { carteiraIrrestrita, pode } from "@/lib/acesso/politica";
import { CamposRegistroConferencia } from "@/components/campos-conferencia";
import { FormularioLancamentoManual } from "@/components/formulario-lancamento-manual";
import { registrarBaixaRecebimentoManual, registrarBaixaRecebimentoWidesys } from "@/app/(app)/recebimentos/novo/actions";
import { hojeISO } from "@/lib/dominio/periodo";
import { tipoBaixaRecebimento } from "@/lib/unificacao/baixa-recebimento";

const CAMPOS_RESERVADOS = new Set(["taxa", "administracao", "composicao"]);
const campoVisivel = (registro: FonteUnificacao, chave: string) => !CAMPOS_RESERVADOS.has(chave)
  && (registro.origem === "WIDESYS" || registro.proveniencia?.tipo === "CADASTRO_MANUAL" || registro.campos[chave]?.tipo !== "dinheiro");
// Projeção explícita: não enviar objetos do DAL nem campos reservados ao cliente.
const campoProjetado = (campo: CampoFonte): CampoFonte => ({ rotulo: campo.rotulo, valor: campo.valor, ...(campo.tipo ? { tipo: campo.tipo } : {}) });
type ContextoConferencia = { retorno: string; hrefDetalhe: string; hrefExcluir?: string; priorizarBaixa?: boolean };
const ROTAS_FINANCEIRAS: Record<string, string | undefined> = {
  RECEBER: "/recebimentos",
  PAGAR: "/financeiro/contas-a-pagar",
  MOVIMENTO: "/caixa",
  BAIXA_RECEBER: "/recebimentos",
  BAIXA_PAGAR: "/financeiro/contas-a-pagar",
};

function detalhesFinanceiros({ registro, baixas, rota, contextual, excluir, acao, priorizarBaixa }: { registro: LinhaUnificada; baixas: LinhaUnificada[]; rota: string; contextual: boolean; excluir: React.ReactNode; acao?: React.ReactNode; priorizarBaixa?: boolean }) {
  const rotulo = ROTULOS_DOMINIO[registro.dominio];
  const avisos = registro.avisos.length ? <ul className="mt-3 space-y-1 text-xs text-amber-800">{registro.avisos.map(aviso => <li key={aviso}>{motivoUnificacao(aviso)}</li>)}</ul> : null;
  return <div className="min-w-0 space-y-4">
    {contextual ? <header className="flex flex-wrap items-start justify-between gap-3 border-b border-contorno pb-4">
      <div className="min-w-0"><h2 className="break-words text-lg font-bold">{registro.titulo}</h2><p className="mt-1 break-words text-xs text-tinta-suave">{registro.descricao}</p></div>
    </header> : <PageHeader titulo={registro.titulo} descricao={`${rotulo} · ${registro.descricao}`} acoes={<><Link prefetch={false} href={rota} className={btnSecundario}>Voltar à lista</Link>{excluir}</>} />}
    {priorizarBaixa && <>{avisos}{acao}</>}
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2"><OrigensUnificadas origens={origensDoRegistro(registro)} /><EstadoUnificado item={registro} /></div>
      {registro.estado === "QUARENTENA" ? <p className="mt-3 text-xs text-tinta-suave">Confira este lançamento no Widesys e importe uma captura atualizada após corrigir a origem.</p> : null}
      {!priorizarBaixa && avisos}
      <CamposRegistroConferencia campos={Object.entries(registro.campos).filter(([chave]) => campoVisivel(registro, chave)).map(([chave, campo]) => ({ chave, campo: campoProjetado(campo) }))} />
    </Card>
    {!priorizarBaixa && acao && (registro.dominio === "MOVIMENTO" ? acao : <details className="rounded-xl border border-contorno bg-carta p-4">
      <summary className="cursor-pointer text-sm font-semibold text-oliva-escura">{registro.dominio === "PAGAR" ? "Registrar pagamento" : "Dar baixa nesta conta"}</summary>
      <div className="mt-3">{acao}</div>
    </details>)}
    {baixas.length ? <Card className="divide-y divide-contorno overflow-hidden">
      <h2 className="p-4 text-sm font-bold">{registro.dominio === "RECEBER" ? "Recebimentos registrados" : "Pagamentos registrados"}</h2>
      {baixas.map(baixa => <details key={baixa.chave} className="p-4">
        <summary className="cursor-pointer text-xs font-semibold text-oliva-escura"><span className="break-words">{dataUnificada(baixa.data)} · {baixa.descricao} · {baixa.origem === "WIDESYS" ? "Widesys" : "Brisa"}</span><span className="ml-2 inline-block"><Sigilo><Dinheiro centavos={baixa.valor} /></Sigilo></span></summary>
        <div className="mt-3"><EstadoUnificado item={baixa} /></div>
        {baixa.avisos.length > 0 && <ul className="mt-3 space-y-1 text-xs text-amber-800">{baixa.avisos.map(aviso => <li key={aviso}>{motivoUnificacao(aviso)}</li>)}</ul>}
        <CamposRegistroConferencia campos={Object.entries(baixa.campos).filter(([chave]) => campoVisivel(baixa, chave)).map(([chave, campo]) => ({ chave, campo: campoProjetado(campo) }))} />
      </details>)}
    </Card> : null}
    {contextual && !priorizarBaixa && excluir && <details><summary className="cursor-pointer text-xs text-tinta-suave">Mais ações</summary><div className="mt-2">{excluir}</div></details>}
  </div>;
}

export async function ConferenciaRegistro({ chave, contexto }: {
  chave: string;
  parametros?: ParametrosUnificacao;
  contexto?: ContextoConferencia;
}) {
  await exigirPaginaAcesso("/unificacao/[chave]");
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  await exigirPerfilUnificacao();
  const acesso = await acessoAtual();
  const rotaFinanceira = ROTAS_FINANCEIRAS[chave.split(":")[1]];
  const detalhe = await detalheUnificado(chave, "");
  if (!detalhe) notFound();
  const { registro, historico, baixas } = detalhe;
  if (contexto && !["RECEBER", "PAGAR"].includes(registro.dominio)) notFound();
  const podeExcluir = acesso.perfil === "ADMINISTRADOR" && carteiraIrrestrita(acesso) && pode(acesso, "governanca.editar");
  const excluir = contexto
    ? contexto.hrefExcluir && podeExcluir && !registro.baixaLocalWidesys ? <Link prefetch={false} href={contexto.hrefExcluir} scroll={false} className={`${btnSecundario} text-erro`}>Excluir da plataforma</Link> : null
    : await ExcluirUnificadoLink({ registro });
  if (rotaFinanceira) {
    if (registro.origem !== "WIDESYS" && registro.proveniencia?.tipo !== "CADASTRO_MANUAL") notFound();
    const manual = registro.proveniencia?.tipo === "CADASTRO_MANUAL";
    const podeEditarCaixa = manual && carteiraIrrestrita(acesso) && pode(acesso, "caixa.editar");
    const tipoBaixa = tipoBaixaRecebimento(registro, acesso);
    const registrarBaixa = tipoBaixa === "WIDESYS" ? registrarBaixaRecebimentoWidesys : registrarBaixaRecebimentoManual;
    const acao = podePagarWidesys(registro, acesso)
      ? <PagamentoWidesys registro={registro} retorno={contexto?.retorno ?? rotaFinanceira} />
      : tipoBaixa
      ? <Card className="p-5">
          <h3 className="text-sm font-bold">Registrar recebimento</h3>
          <div className="mb-4 mt-1 space-y-1 text-sm text-tinta-suave">
            <p>Saldo em aberto <Sigilo><Dinheiro centavos={registro.aberto ?? 0} /></Sigilo>. Para uma baixa parcial, informe o valor que entrou.</p>
            {tipoBaixa === "WIDESYS" && <p>A partir da primeira baixa no Brisa, registre aqui os próximos recebimentos deste título.</p>}
          </div>
          <FormularioLancamentoManual
            acao={registrarBaixa.bind(null, registro.origemId, randomUUID(), contexto?.retorno ?? rotaFinanceira)}
            cancelar={contexto?.retorno ?? rotaFinanceira}
            rotuloEnvio="Confirmar recebimento"
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">Valor recebido (R$)<input className={`${inputBase} mt-1 w-full`} name="valor" inputMode="decimal" placeholder="0,00" required /></label>
              <label className="text-sm">Data do recebimento<input className={`${inputBase} mt-1 w-full`} type="date" name="dataPagamento" defaultValue={hojeISO()} required /></label>
              <label className="text-sm">Forma
                <select className={`${inputBase} mt-1 w-full`} name="via">
                  <option value="PIX">Pix</option><option value="BOLETO">Boleto</option>
                  <option value="DINHEIRO">Dinheiro</option><option value="TRANSFERENCIA">Transferência</option>
                </select>
              </label>
            </div>
          </FormularioLancamentoManual>
        </Card>
      : manual && registro.dominio === "MOVIMENTO" && registro.tituloChave
        ? <Link href={hrefUnificacao(registro.tituloChave)} className={btnSecundario}>Ver conta vinculada</Link>
        : podeEditarCaixa && registro.dominio === "MOVIMENTO" && registro.href
          ? <Link href={registro.href} className={btnSecundario}>Editar movimento</Link>
          : undefined;
    return detalhesFinanceiros({ registro, baixas: baixas.filter(baixa => baixa.origem === "WIDESYS" || (baixa.dominio === `BAIXA_${registro.dominio}` && baixa.lancamentoManual)), rota: rotaFinanceira, contextual: Boolean(contexto), excluir, acao, priorizarBaixa: contexto?.priorizarBaixa });
  }
  return <div className="min-w-0 space-y-4">
    <PageHeader titulo={registro.titulo} descricao={`${ROTULOS_DOMINIO[registro.dominio]} · ${registro.descricao}`} acoes={<>
      <Link prefetch={false} href={`/cadastros/base-unificada?dominio=${registro.dominio}`} className={btnSecundario}>Voltar à lista</Link>
      {registro.href && <Link prefetch={false} href={registro.href} className={btnPrimario}>Abrir cadastro</Link>}
      {excluir}
    </>} />
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <OrigensUnificadas origens={origensDoRegistro(registro)} />
        <EstadoUnificado item={registro} />
      </div>
      <CamposRegistroConferencia campos={Object.entries(registro.campos)
        .filter(([chave]) => campoVisivel(registro, chave))
        .map(([chave, campo]) => ({ chave, campo: campoProjetado(campo) }))} />
    </Card>
    {historico.length > 0 && <Card className="p-5">
      <h2 className="text-sm font-bold">Histórico do cadastro</h2>
      <ol className="mt-4 space-y-3">{historico.map((h, i) =>
        <li key={i} className="border-l-2 border-contorno pl-4">
          <p className="text-xs font-semibold">
            {({ VINCULAR: "Vínculo confirmado", DISTINTO: "Registro distinto confirmado", REABRIR: "Decisão reaberta", CONFERIR_ORIGEM_WIDESYS: "Origem conferida no Widesys" } as Record<string, string>)[h.acao] ?? h.acao}
            {" · "}{new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(h.criadoEm)}
          </p>
          {h.acao !== "CONFERIR_ORIGEM_WIDESYS" && <p className="mt-1 text-xs text-tinta-suave">{h.justificativa}</p>}
        </li>
      )}</ol>
    </Card>}
  </div>;
}
