import { podePagarWidesys } from "@/lib/pagamentos-widesys/regras";
import { PagamentoWidesys } from "./pagamento-widesys";
import Link from "next/link";
import { listarTitulosFinanceiros, listarUnificados } from "@/lib/consultas/unificacao";
import { DOMINIOS_UNIFICACAO, type DominioUnificacao } from "@/lib/unificacao/tipos";
import { filtroOrigemVisivel, origensDoRegistro } from "@/lib/unificacao/origens";
import { explicarConsolidacao } from "@/components/situacao-consolidacao";
import { Card, PageHeader, btnPrimario, btnSecundario } from "@/components/ui";
import { primeiroParametro, mensagemUnificacao, hrefUnificacao, motivoUnificacao, dataUnificada, exigirPerfilUnificacao, type ParametrosUnificacao } from "@/components/unificacao-apresentacao";
import { contextoFinanceiro, validarRetornoFinanceiro } from "@/lib/interface/contexto-financeiro";
import { JanelaContextual } from "@/components/janela-contextual";
import { ConferenciaRegistro } from "@/components/conferencia-registro";
import { TelaExclusao } from "@/app/(app)/cadastros/governanca/exclusao";
import { TabelaOperacaoUnificada, type LinhaTabelaOperacao } from "@/components/tabela-operacao-unificada";
import { FiltrosOperacaoUnificada } from "@/components/filtros-operacao-unificada";
import { ResumoOperacaoUnificada } from "@/components/resumo-operacao-unificada";
import { acessoAtual } from "@/lib/acesso/servidor";
import { carteiraIrrestrita, pode, podeAbrirRota } from "@/lib/acesso/politica";
import { alvoExclusaoUnificado } from "@/lib/governanca/alvos-ui";
import { ProvedorRateioDespesa } from "@/components/rateio-despesa-botao";
import { ResumoRateiosDespesas } from "@/components/resumo-rateios-despesas";
import { CategoriasDespesaBotao } from "@/components/categorias-despesa-botao";
import { tipoBaixaRecebimento } from "@/lib/unificacao/baixa-recebimento";
import { ExportarContas } from "./exportar-financeiro";
import { podeExportarContas } from "@/lib/relatorios/contas";
import { hrefFinanceiroPeriodo } from "@/lib/consultas/rota-financeira";

export { ESTADOS_UNIFICACAO, primeiroParametro, mensagemUnificacao, hrefUnificacao, motivoUnificacao, dataUnificada, exigirPerfilUnificacao, podeAcessarUnificacao, EstadoUnificado, OrigensUnificadas, type ParametrosUnificacao } from "@/components/unificacao-apresentacao";

const DOMINIOS_CADASTRAIS = ["PESSOA", "IMOVEL", "CONTRATO", "PARAMETRO"];

export async function OperacaoUnificada({ dominio: dominioFixo, titulo, base, parametros = {}, nativo, acoesCadastro }: {
  dominio?: DominioUnificacao; titulo: string; base: string; parametros?: ParametrosUnificacao;
  acoesCadastro?: React.ReactNode;
  nativo?: { href: string; rotulo: string };
}) {
  await exigirPerfilUnificacao();
  const dominioSolicitado = DOMINIOS_UNIFICACAO.find(dominio => dominio === primeiroParametro(parametros.dominio) && (base !== "/cadastros/base-unificada" || DOMINIOS_CADASTRAIS.includes(dominio)));
  const dominio = dominioFixo ?? dominioSolicitado ?? (base === "/cadastros/base-unificada" ? "PESSOA" : undefined);
  const financeiro = ["RECEBER", "PAGAR"].includes(dominio ?? "");
  const movimento = dominio === "MOVIMENTO";
  const baixa = ["BAIXA_RECEBER", "BAIXA_PAGAR"].includes(dominio ?? "");
  const fonteFinanceiraUnica = financeiro || movimento || baixa;
  const estadoSolicitado = primeiroParametro(parametros.estado) ?? "";
  const estado = fonteFinanceiraUnica && !["ATIVO", "QUARENTENA", "AUSENTE"].includes(estadoSolicitado) ? "" : estadoSolicitado;
  const origem = fonteFinanceiraUnica ? "" : filtroOrigemVisivel(primeiroParametro(parametros.origem));
  const parametrosContextuais = fonteFinanceiraUnica ? { ...parametros, origem: undefined, estado, destino: undefined, buscarDestino: undefined } : parametros;
  const q = (primeiroParametro(parametros.q) ?? "").slice(0, 120);
  const mes = primeiroParametro(parametros.mes) ?? "";
  const de = primeiroParametro(parametros.de) ?? "";
  const ate = primeiroParametro(parametros.ate) ?? "";
  const papel = primeiroParametro(parametros.papel) ?? "";
  const vencidos = financeiro && primeiroParametro(parametros.vencidos) === "1";
  const solicitado = primeiroParametro(parametros.situacao);
  const situacao: "aberto" | "quitado" | undefined = financeiro && !vencidos && (solicitado === "aberto" || solicitado === "quitado") ? solicitado : undefined;
  const pagina = Number(primeiroParametro(parametros.pagina)) || 1;
  const tamanhoSolicitado = Number(primeiroParametro(parametros.porPagina));
  const porPagina = [25, 50, 100].includes(tamanhoSolicitado) ? tamanhoSolicitado : 25;
  const filtros = { estado: estado || undefined, origem: origem || undefined, q, mes, de, ate, papel: papel || undefined, vencidos, situacao, pagina, porPagina };
  const dados = dominio === "PAGAR" || dominio === "RECEBER"
    ? await listarTitulosFinanceiros({ ...filtros, dominio })
    : await listarUnificados({ ...filtros, dominio });
  const contexto = financeiro ? contextoFinanceiro(base, parametrosContextuais) : null;
  const chaveSelecionada = primeiroParametro(parametros.registro);
  const painel = primeiroParametro(parametros.painel);
  // URLs servem apenas para navegação. O componente de detalhe/exclusão autoriza novamente no servidor.
  const selecionadoManual = dados.itens.some(item => item.chave === chaveSelecionada && item.proveniencia?.tipo === "CADASTRO_MANUAL");
  const acesso = await acessoAtual();
  const podeDetalhar = podeAbrirRota(acesso, "/unificacao");
  const selecaoValida = (painel === "excluir" || podeDetalhar) && contexto && chaveSelecionada && (chaveSelecionada.startsWith("WIDESYS:") || selecionadoManual || (painel === "detalhe" && chaveSelecionada.startsWith("BRISA:"))) && chaveSelecionada.split(":")[1] === dominio
    && (painel === "detalhe" || painel === "excluir" || (painel === "baixa" && dominio === "RECEBER"))
    && validarRetornoFinanceiro(`${contexto.retorno}${contexto.retorno.includes("?") ? "&" : "?"}${new URLSearchParams({ registro: chaveSelecionada, painel })}`);
  const pagamento = painel === "pagamento" && dominio === "PAGAR" && contexto && chaveSelecionada
    && contexto.hrefPagamento(chaveSelecionada) !== contexto.retorno
    ? dados.itens.find(item => item.chave === chaveSelecionada && podePagarWidesys(item, acesso)) : undefined;
  const conteudoJanela = painel === "pagamento" && contexto && dominio === "PAGAR"
    ? pagamento ? <PagamentoWidesys registro={pagamento} retorno={contexto.retorno} />
      : <p role="alert">Esta conta não está mais disponível para pagamento nesta lista. Feche a janela e confira o saldo e os filtros.</p>
    : selecaoValida ? painel === "excluir"
    ? await TelaExclusao({ tipo: "TITULO", origemId: chaveSelecionada!, contexto: { retorno: contexto!.retorno } })
    : await ConferenciaRegistro({ chave: chaveSelecionada!, parametros: parametrosContextuais, contexto: { retorno: contexto!.retorno, hrefDetalhe: contexto!.hrefDetalhe(chaveSelecionada!), hrefExcluir: contexto!.hrefExcluir(chaveSelecionada!), priorizarBaixa: painel === "baixa" } })
    : null;
  const hrefDetalhe = (chave: string) => contexto?.hrefDetalhe(chave) ?? hrefUnificacao(chave);
  const retornoNovo = contexto?.retorno && contexto.retorno !== base ? "?" + new URLSearchParams({ voltar: contexto.retorno }) : "";
  const permiteExcluir = acesso.perfil === "ADMINISTRADOR" && pode(acesso, "governanca.editar") && carteiraIrrestrita(acesso);
  const permiteVerRateio = dominio === "PAGAR" && carteiraIrrestrita(acesso) && pode(acesso, "despesas.ver");
  const permiteEditarRateio = permiteVerRateio && pode(acesso, "despesas.editar");
  const novoLancamento = dominio === "PAGAR" && permiteEditarRateio
    ? { href: "/financeiro/contas-a-pagar/novo", rotulo: "Nova conta a pagar" }
    : dominio === "RECEBER" && pode(acesso, "recebimentos.editar") && pode(acesso, "pagamentos.conciliar")
      ? { href: "/recebimentos/novo", rotulo: "Nova conta a receber" }
      : movimento && pode(acesso, "caixa.editar")
        ? { href: mes ? `/caixa/novo?${new URLSearchParams({ mes })}` : "/caixa/novo", rotulo: "Novo movimento" }
        : null;
  // Somente campos já visíveis na lista atravessam a fronteira RSC/cliente.
  // Nunca enviar o objeto do DAL, candidatos, campos fiscais, documentos ou hashes.
  const itensTabela: LinhaTabelaOperacao[] = dados.itens.map(item => {
    const alvo = permiteExcluir ? alvoExclusaoUnificado(item) : null;
    const tipoBaixa = podeDetalhar && contexto && tipoBaixaRecebimento(item, acesso);
    return {
      chave: item.chave,
      dominio: item.dominio,
      titulo: item.titulo,
      descricao: item.descricao,
      origens: origensDoRegistro(item),
      papeis: item.papeis ?? [],
      estado: item.estado,
      vencido: item.vencido,
      ocultarDetalhe: !podeDetalhar,
      conferidoManualmente: item.conferidoManualmente,
      conferidoPorRegra: item.conferidoPorRegra,
      conferidoNaOrigem: item.conferidoNaOrigem,
      cancelado: item.cancelado,
      informativo: item.informativo,
      contabiliza: item.contabiliza,
      aviso: item.avisos.length ? motivoUnificacao(item.avisos[0]) : null,
      impacto: fonteFinanceiraUnica ? item.contabiliza ? "Este registro compõe os totais." : "Este registro está fora dos totais." : explicarConsolidacao(item),
      data: dataUnificada(item.vencimento ?? item.data),
      competencia: item.competencia ?? null,
      valor: financeiro || movimento || baixa ? item.valor ?? null : null,
      pago: financeiro ? item.pago ?? null : null,
      aberto: financeiro ? item.aberto ?? null : null,
      natureza: movimento || baixa ? item.natureza ?? null : null,
      hrefDetalhe: hrefDetalhe(item.chave),
      hrefCadastro: contexto || (movimento && item.proveniencia?.tipo === "CADASTRO_MANUAL") ? null : item.href,
      ...(contexto && podePagarWidesys(item, acesso) ? { hrefPagamento: contexto.hrefPagamento(item.chave) } : {}),
      ...(contexto && tipoBaixa ? { hrefBaixaRecebimento: contexto.hrefBaixa(item.chave) } : {}),
      exclusao: alvo ? {
        href: contexto?.hrefExcluir(item.chave) ?? `/cadastros/governanca?${new URLSearchParams({ tipo: alvo.tipo, origemId: alvo.origemId, modo: "excluir" })}`,
        rotulo: alvo.rotulo ?? "Excluir da plataforma",
      } : null,
      rateio: permiteEditarRateio && item.dominio === "PAGAR" && ["ATIVO", "QUARENTENA"].includes(item.estado)
        ? item.origem === "WIDESYS" ? { origemChave: item.chave }
          : item.proveniencia?.tipo === "CADASTRO_MANUAL" ? { id: item.origemId, pagar: item.estado === "ATIVO" && item.contabiliza && !item.cancelado && (item.aberto ?? 0) > 0 && pode(acesso, "caixa.editar") } : undefined
        : undefined,
    };
  });
  const hrefLista = (opcoes: { pagina?: number; situacao?: string }) => {
    const p = new URLSearchParams();
    for (const [nome, valor] of Object.entries({ dominio: dominioFixo ? "" : dominio, estado: opcoes.situacao === undefined ? estado : "", origem, q, mes, de, ate, papel, situacao: opcoes.situacao === "vencidos" ? "" : opcoes.situacao ?? situacao, vencidos: (opcoes.situacao === "vencidos" || (opcoes.situacao === undefined && vencidos)) ? "1" : "" })) if (valor) p.set(nome, valor);
    if (porPagina !== 25) p.set("porPagina", String(porPagina));
    if (opcoes.pagina) p.set("pagina", String(opcoes.pagina));
    return `${base}?${p}`;
  };
  const hrefPagina = (pagina: number) => hrefLista({ pagina });
  const filtrosExportacao = new URLSearchParams();
  for (const [nome, valor] of Object.entries({ estado, q, de, ate, papel, situacao, vencidos: vencidos ? "1" : "" })) {
    if (valor) filtrosExportacao.set(nome, valor);
  }
  const situacaoAtual = vencidos ? "vencidos" : situacao ?? "";
  const atalhos = [["", "Todas"], ["aberto", "Em aberto"], ["vencidos", "Vencidas"], ["quitado", dominio === "RECEBER" ? "Recebidas" : "Pagas"]];
  const sucesso = primeiroParametro(parametros.ok);
  const mensagemOk = sucesso && <div role="status"><Card nivel="otimo" className="mb-4 p-4 text-sm">{mensagemUnificacao(sucesso)}</Card></div>;
  return <ProvedorRateioDespesa><div>
    <PageHeader titulo={titulo}
      descricao={dominio === "PAGAR" && itensTabela.some(item => item.hrefPagamento) ? "Já pagou uma conta? Clique em Registrar pagamento na linha da despesa para dar baixa total ou parcial." : dominio === "RECEBER" && itensTabela.some(item => item.hrefBaixaRecebimento) ? "Recebeu um valor? Localize a conta e clique em Dar baixa para registrar o valor total ou parcial." : undefined}
      acoes={<>
        {!fonteFinanceiraUnica && nativo && podeAbrirRota(acesso, nativo.href.split("?")[0]) ? <Link prefetch={false} href={nativo.href} className={btnSecundario}>{nativo.rotulo}</Link> : null}
        {permiteVerRateio && <>
          <ResumoRateiosDespesas />
          {podeAbrirRota(acesso, "/cadastros/fornecedores") && <Link href="/cadastros/fornecedores" prefetch={false} className={btnSecundario}>Fornecedores</Link>}
          {acesso.perfil === "ADMINISTRADOR" && <CategoriasDespesaBotao />}
        </>}
        {acoesCadastro}
        {movimento && <Link href={hrefFinanceiroPeriodo("/caixa/fluxo", { mes, de, ate })} prefetch={false} className={btnSecundario}>Fluxo de caixa</Link>}
        {(dominio === "PAGAR" || dominio === "RECEBER") && podeExportarContas(acesso) &&
          <ExportarContas key={hrefLista({})} tipo={dominio === "PAGAR" ? "pagar" : "receber"}
            disponiveis={dados.competenciasDisponiveis ?? []} mes={mes} filtros={filtrosExportacao.toString()} />}
        {novoLancamento && <Link href={novoLancamento.href + retornoNovo} prefetch={false} className={btnPrimario}>{novoLancamento.rotulo}</Link>}
      </>}
    />
    {primeiroParametro(parametros.erro) ? <Card nivel="critico" className="mb-4 p-4 text-sm">{primeiroParametro(parametros.erro)}</Card> : null}
    {!conteudoJanela && mensagemOk}
    {fonteFinanceiraUnica && <ResumoOperacaoUnificada
      aReceber={dominio === "RECEBER"}
      financeiro={financeiro}
      movimento={movimento}
      fonteFinanceiraUnica={fonteFinanceiraUnica}
      devido={financeiro ? dados.resumo.devido : 0}
      pago={financeiro ? dados.resumo.pago : 0}
      aberto={financeiro ? dados.resumo.aberto : 0}
      entradas={movimento ? dados.resumo.entradas : 0}
      saidas={movimento ? dados.resumo.saidas : 0}
      ativos={!financeiro && !movimento ? dados.resumo.ativos : 0}
      vinculados={!financeiro && !movimento ? dados.resumo.vinculados : 0}
      pendentes={dados.resumo.pendentes}
      quarentena={dados.resumo.quarentena}
    />}
    <div id="lista-lancamentos" className="scroll-mt-20" />
    <Card className="overflow-hidden">
      {financeiro && <nav aria-label="Atalhos por situação" className="grid grid-cols-2 gap-2 border-b border-contorno p-3 text-center sm:flex sm:flex-wrap sm:p-4">{atalhos.map(([valor, rotulo]) => <Link prefetch={false} key={valor} href={hrefLista({ situacao: valor })} aria-current={situacaoAtual === valor ? "page" : undefined} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${situacaoAtual === valor ? "border-oliva bg-oliva/10 text-oliva-escura" : "border-contorno text-tinta-suave hover:bg-slate-50"}`}>{rotulo}</Link>)}</nav>}
      <FiltrosOperacaoUnificada key={"filtros:" + hrefLista({})} situacao={situacao} base={base} dominio={dominio ?? ""} dominioFixo={Boolean(dominioFixo)} dominiosDisponiveis={!fonteFinanceiraUnica ? DOMINIOS_CADASTRAIS : undefined} financeiro={financeiro} movimento={movimento} baixa={baixa} fonteFinanceiraUnica={fonteFinanceiraUnica} q={q} origem={origem} estado={estado} mes={mes} de={de} ate={ate} papel={papel} vencidos={vencidos} porPagina={porPagina} />
      <div className="border-b border-contorno bg-slate-50/60 px-4 py-2 text-xs text-tinta-suave" role="status">
        {dados.total} {dados.total === 1 ? "registro" : "registros"}{dados.paginas > 1 && ` · página ${dados.pagina} de ${dados.paginas}`}
      </div>
      <TabelaOperacaoUnificada
        key={contexto?.retorno ?? hrefLista({ pagina: dados.pagina })}
        itens={itensTabela} financeiro={financeiro} exibirDominio={!dominioFixo}
        exibirValor={movimento || baixa} contextual={Boolean(contexto)}
        exclusaoLote={permiteExcluir && contexto && (dominio === "RECEBER" || dominio === "PAGAR")
          ? { dominio, contexto: contexto.retorno } : undefined}
      />
      {dados.paginas > 1 && <div className="flex justify-end border-t border-contorno p-4"><div className="flex gap-2">{dados.pagina > 1 ? <Link prefetch={false} className={btnSecundario} href={hrefPagina(dados.pagina - 1)}>Anterior</Link> : null}{dados.pagina < dados.paginas ? <Link prefetch={false} className={btnSecundario} href={hrefPagina(dados.pagina + 1)}>Próxima</Link> : null}</div></div>}
    </Card>
    {conteudoJanela && contexto ? <JanelaContextual titulo={painel === "pagamento" ? "Registrar pagamento" : painel === "excluir" ? "Excluir ou restaurar registro" : painel === "baixa" ? "Baixa do título" : "Detalhes do lançamento"} retorno={contexto.retorno} selecao={`${chaveSelecionada}:${painel}`}>{mensagemOk}{conteudoJanela}</JanelaContextual> : null}
  </div></ProvedorRateioDespesa>;
}
