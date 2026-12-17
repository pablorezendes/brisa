import Link from "next/link";
import { acessoAtual } from "@/lib/acesso/servidor";
import { navegacaoAcesso, pode, podeVerContabilidade } from "@/lib/acesso/politica";
import { destinoDisponivel } from "@/lib/interface/atalhos-operacao";
import { formatarCompetencia, normalizar } from "@/lib/dominio/normalizacao";
import { consultarCarteira } from "@/lib/acesso/carteira";
import { consultarResumoRateios } from "@/lib/consultas/rateios";
import { prisma } from "@/lib/db";
import { Card, PageHeader, Dinheiro, Sigilo, btnPrimario, btnSecundario, inputBase } from "@/components/ui";

export default async function CarteiraPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const acesso = await acessoAtual();
  if (!pode(acesso, "carteira.ver")) {
    return <><PageHeader titulo="Minha carteira" /><Card className="p-5 text-sm">Seu acesso ainda não foi liberado. Solicite ao administrador a função e a carteira necessárias.</Card></>;
  }
  const sp = await searchParams;
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const atual = `${hoje.find(p => p.type === "year")!.value}-${hoje.find(p => p.type === "month")!.value}`;
  const mes = typeof sp.mes === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.mes) ? sp.mes : atual;
  const abas = [
    ...(pode(acesso, "cadastros.ver") ? [{ id: "imoveis", nome: "Imóveis" }, { id: "empreendimentos", nome: "Empreendimentos" }, { id: "clientes", nome: "Clientes" }] : []),
    ...(pode(acesso, "contratos.ver") ? [{ id: "contratos", nome: "Contratos" }] : []),
    ...(pode(acesso, "financeiro.ver") ? [{ id: "financeiro", nome: "Financeiro" }, { id: "custos", nome: "Custos rateados" }] : []),
  ];
  const aba = abas.find(a => a.id === sp.aba)?.id ?? abas[0]?.id ?? "";
  const porMes = aba === "financeiro" || aba === "custos";
  const destino = porMes ? "/financeiro" : aba === "contratos" ? "/contratos" : "/cadastros";
  const podeAbrir = destinoDisponivel(navegacaoAcesso(acesso), acesso.perfil, destino);
  const dados = await consultarCarteira(prisma, acesso, mes);
  const busca = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const termo = normalizar(busca);
  const corresponde = (v: object) => !termo || Object.values(v).some(x => typeof x === "string" && normalizar(x).includes(termo));
  const itens = (aba === "clientes" ? dados.clientes : aba === "empreendimentos" ? dados.empreendimentos : dados.imoveis).filter(corresponde);
  const contratos = dados.contratos.filter(corresponde);
  const titulos = dados.titulos.filter(corresponde);
  const rateios = aba === "custos" ? await consultarResumoRateios(prisma, acesso, mes) : null;
  const custos = rateios?.custos.filter(corresponde) ?? [];
  const total = aba === "custos" ? custos.length : aba === "contratos" ? contratos.length : aba === "financeiro" ? titulos.length : itens.length;
  const paginas = Math.max(1, Math.ceil(total / 30));
  const pagina = Math.min(paginas, Math.max(1, Math.floor(Number(sp.pagina) || 1)));
  const trecho = <T,>(xs: T[]) => xs.slice((pagina - 1) * 30, pagina * 30);
  const url = (a: string, pg = 1, q = a === aba ? busca : "") => {
    const params = new URLSearchParams({ aba: a, mes });
    if (q) params.set("q", q);
    if (pg > 1) params.set("pagina", String(pg));
    return `/carteira?${params}`;
  };
  return <>
    <PageHeader titulo="Minha carteira" descricao="Esta área é somente para consulta. Escolha uma seção para ver os dados liberados para você."
      acoes={<>
        {acesso.perfil === "CONTABILIDADE" && podeVerContabilidade(acesso) &&
          <Link className={btnPrimario} prefetch={false} href={`/contabilidade?mes=${mes}`}>Abrir Contabilidade</Link>}
        {podeAbrir && <Link className={btnSecundario} prefetch={false} href={porMes ? `/financeiro?mes=${mes}` : destino}>Abrir {porMes ? "Financeiro" : aba === "contratos" ? "Contratos" : "Cadastros"}</Link>}
      </>} />
    <nav className="mb-5 flex flex-wrap gap-2" aria-label="Seções da carteira">{abas.map(a => <Link key={a.id} prefetch={false} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${aba === a.id ? "border-oliva bg-oliva text-white" : "border-contorno bg-white"}`} href={url(a.id)} aria-current={aba === a.id ? "page" : undefined}>{a.nome}</Link>)}</nav>
    <form key={`${aba}:${mes}:${busca}`} className="mb-5 flex flex-wrap items-end gap-3" action="/carteira">
      <input type="hidden" name="aba" value={aba} />
      {porMes ? <label className="grid w-full gap-1 text-xs font-semibold sm:w-auto">Competência<input className={inputBase} type="month" name="mes" defaultValue={mes} /></label> : <input type="hidden" name="mes" value={mes} />}
      <label className="grid min-w-0 flex-[1_1_16rem] gap-1 text-xs font-semibold">Buscar nesta seção<input className={inputBase} type="search" name="q" maxLength={100} defaultValue={busca} placeholder={aba === "custos" ? "Empreendimento" : "Nome, imóvel ou situação"} /></label>
      <button className={btnSecundario} type="submit">Aplicar filtros</button>
      {busca && <Link className={btnSecundario} prefetch={false} href={url(aba, 1, "")}>Limpar busca</Link>}
    </form>
    {aba === "custos" ? <Card className="mb-4 p-4"><p className="text-xs text-tinta-suave">Custo apropriado à sua carteira nesta seleção</p><p className="mt-1 text-2xl font-bold"><Sigilo><Dinheiro centavos={custos.reduce((s, c) => s + c.valor, 0)} /></Sigilo></p><p className="mt-2 text-xs leading-relaxed text-tinta-suave">Somente sua parcela das notas conferidas, por competência. Não inclui a nota integral, anexos, pagamentos globais ou custos de outras carteiras. Não some este valor aos títulos ou ao caixa.</p></Card> : null}
    {aba === "custos" ? <Card className="overflow-hidden"><div className="border-b border-contorno p-4 text-sm font-semibold">Custos rateados · {total} resultado(s)</div>{total ? <div className="tabela-scroll overflow-x-auto" role="region" aria-label="Custos rateados da carteira autorizada" tabIndex={0}><table className="tabela"><thead><tr><th>Empreendimento autorizado</th><th>Competência</th><th>Parcelas</th><th>Custo da sua carteira</th></tr></thead><tbody>{trecho(custos).map(c => <tr key={`${c.empreendimentoId}:${c.competencia}`}><td>{c.empreendimento}</td><td>{c.competencia}</td><td>{c.parcelas}</td><td><Sigilo><Dinheiro centavos={c.valor} /></Sigilo></td></tr>)}</tbody></table></div> : <p className="p-6 text-sm text-tinta-suave">Nenhum custo rateado conferido e autorizado nesta competência.</p>}<div className="flex items-center justify-between gap-3 border-t border-contorno p-4 text-sm">{pagina > 1 ? <Link className={btnSecundario} href={url(aba, pagina - 1)}>Anterior</Link> : <span />}<span>Página {pagina} de {paginas}</span>{pagina < paginas ? <Link className={btnSecundario} href={url(aba, pagina + 1)}>Próxima</Link> : <span />}</div></Card> : <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-contorno p-4">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="font-semibold">{abas.find(a => a.id === aba)?.nome ?? "Acesso pendente"}</h2>
          <span className="text-xs text-tinta-suave">{total} registro(s) autorizado(s)</span>
        </div>
        {aba === "financeiro" && pode(acesso, "relatorios.exportar") && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Exportar financeiro do mês inteiro">
            <span className="text-xs text-tinta-suave">Exportar {formatarCompetencia(mes)} inteiro{busca ? " (sem a busca)" : ""}</span>
            <a className={btnSecundario} href={`/carteira/exportar?mes=${mes}&formato=pdf`}>PDF</a>
            <a className={btnSecundario} href={`/carteira/exportar?mes=${mes}&formato=xlsx`}>Excel</a>
            <a className={btnSecundario} href={`/carteira/exportar?mes=${mes}`}>CSV</a>
          </div>
        )}
      </div>
      {total === 0 ? <div className="p-8 text-sm text-tinta-suave">{busca ? "Nenhum resultado para esta busca. Tente outro nome ou limpe a busca." : "Nenhum registro disponível nesta seção. Se faltar algum dado, confira seu acesso com o administrador."}</div> : <div className="tabela-scroll overflow-x-auto" role="region" aria-label="Registros da carteira autorizada" tabIndex={0}><table className="tabela">
        {aba === "financeiro" ? <><thead><tr><th>Origem</th><th>Natureza</th><th>Imóvel / cliente</th><th>Vencimento</th><th>Devido</th><th>Pago</th><th>Em aberto</th></tr></thead><tbody>{trecho(titulos).map(t => <tr key={t.id}><td>{t.origem}</td><td>{t.natureza === "PAGAR" ? "A pagar" : "A receber"}</td><td>{t.imovel}<div className="text-xs text-tinta-suave">{t.cliente}</div></td><td>{t.vencimento ?? "Não informado"}</td><td><Sigilo><Dinheiro centavos={t.devido} /></Sigilo></td><td><Sigilo><Dinheiro centavos={t.pago} /></Sigilo></td><td><Sigilo><Dinheiro centavos={t.aberto} /></Sigilo></td></tr>)}</tbody></> : aba === "contratos" ? <><thead><tr><th>Imóvel</th><th>Cliente</th><th>Situação</th><th>Início</th><th>Fim</th><th>Origem</th></tr></thead><tbody>{trecho(contratos).map(c => <tr key={c.id}><td>{c.imovel}</td><td>{c.cliente}</td><td>{c.situacao}</td><td>{c.inicio ?? "—"}</td><td>{c.fim ?? "—"}</td><td>{c.origem}</td></tr>)}</tbody></> : <><thead><tr><th>Nome</th><th>{aba === "clientes" ? "Categoria" : "Empreendimento"}</th><th>Origem</th>{aba === "clientes" && pode(acesso, "cadastros.sensiveis") ? <><th>Documento</th><th>Contato</th></> : null}</tr></thead><tbody>{trecho(itens).map(i => <tr key={i.id}><td>{i.nome}</td><td>{i.grupo}</td><td>{i.origem}</td>{aba === "clientes" && pode(acesso, "cadastros.sensiveis") ? <><td>{i.documento ?? "—"}</td><td>{i.contato ?? "—"}</td></> : null}</tr>)}</tbody></>}
      </table></div>}
      <div className="flex items-center justify-between gap-3 border-t border-contorno p-4 text-sm">{pagina > 1 ? <Link className={btnSecundario} href={url(aba, pagina - 1)}>Anterior</Link> : <span />}<span>Página {pagina} de {paginas}</span>{pagina < paginas ? <Link className={btnSecundario} href={url(aba, pagina + 1)}>Próxima</Link> : <span />}</div>
    </Card>}
    {aba === "financeiro" ? <p className="mt-3 text-xs leading-relaxed text-tinta-suave">Esta lista reúne os títulos do Brisa e do Widesys vinculados aos contratos liberados para você. Comissões são restritas.</p> : null}
  </>;
}
