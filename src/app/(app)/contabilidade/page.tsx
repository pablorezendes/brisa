import Link from "next/link";
import { notFound } from "next/navigation";
import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { montarPolitica, podeEditarContabilidade, podeExportarContabilidade, podeFecharContabilidade, podeVerContabilidade } from "@/lib/acesso/politica";
import { prisma } from "@/lib/db";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import { mesValido } from "@/lib/relatorios/fluxo";
import { consultar, empresasVisiveis, situacaoLivro } from "@/lib/contabilidade/consulta";
import { mesHoje } from "@/lib/contabilidade/dominio";
import { formatarCnpj } from "@/lib/contabilidade/tipos";
import { livros, type Livro } from "@/lib/contabilidade/livros";
import { Card, PageHeader, btnSecundario, btnPrimario, inputBase } from "@/components/ui";
import { FilaContabil } from "@/components/fila-contabil";
import { DistribuicaoCnpj } from "@/components/distribuicao-cnpj";
import { painelDistribuicao } from "@/lib/contabilidade/distribuicao";
import { LivroContabil } from "@/components/livro-contabil";
import { salvarContabil } from "./actions";
import { Cadastro, Campos, Configurar, Fechar, Ajustes } from "./formularios";

export const metadata={title:"Contabilidade — Brisa"};
const abas={grupos:"Distribuir por grupo",distribuir:"Distribuir",classificar:"Classificar",ajustes:"Ajustes",livros:"Livros e relatórios",fechar:"Fechamento",configurar:"Configuração"};
const relatorios={diario:"Diário",razao:"Razão",balancete:"Balancete",dre:"DRE",balanco:"Balanço patrimonial"};
type Aba=keyof typeof abas;
const faixas="flex flex-wrap items-end justify-between gap-3";
const dica="text-[13px] leading-relaxed text-tinta-suave";
const abaLink=(ativa:boolean)=>"inline-flex items-center gap-2 rounded-lg px-3 py-2.5 text-[13px] font-semibold "+(ativa?"bg-oliva text-white":"text-tinta-suave hover:bg-slate-100");
const botao="text-[13px] font-semibold text-oliva-escura underline underline-offset-4";
type Params=Promise<Record<string,string|string[]|undefined>>;
export default async function Contabilidade({searchParams}:{searchParams:Params}){
  await exigirPaginaAcesso("/contabilidade");
  const p=await acessoAtual(), admin=p.perfil==="ADMINISTRADOR";
  const params=await searchParams;
  const ler=(k:string)=>typeof params[k]==="string"?params[k]:"";
  const empresas=await empresasVisiveis(prisma,p);
  const ep=ler("empresa")?empresas.find(x=>x.id===ler("empresa")):empresas[0];
  const mesSolicitado=mesValido(ler("mes"))?ler("mes"):mesHoje();
  const msg=ler("erro")||ler("ok");
  const aviso=msg&&<div role={ler("erro")?"alert":"status"} className={"rounded-xl border p-4 text-sm "+(ler("erro")?"border-red-200 bg-red-50 text-red-800":"border-emerald-200 bg-emerald-50 text-emerald-900")}>{msg.slice(0,220)}</div>;
  if(!ep){
    if(ler("empresa"))notFound();
    return <div className="space-y-5"><PageHeader titulo="Contabilidade" descricao="Um livro para cada empresa, conectado aos registros financeiros do Brisa."/>{aviso}
      {admin?<div className="grid max-w-6xl items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card className="p-6">
          <p className="text-xs font-bold uppercase tracking-widest text-oliva-escura">Primeiro acesso</p>
          <h2 className="mt-2 text-xl font-bold">Cadastre a primeira empresa</h2>
          <p className={dica+" mt-2"}>Comece pelo CNPJ responsável pela escrituração. Você poderá incluir outras empresas em Configuração.</p>
          <Cadastro mes={mesSolicitado}/>
        </Card>
        <Card className="space-y-5 p-6"><h2 className="font-bold">Como preparar o mês</h2>
          {[
            ["Distribua os registros","Selecione os títulos e movimentos do Financeiro que pertencem a cada empresa. Os vínculos comprovados acompanham a seleção."],
            ["Libere o contador","Em Configuração, vincule cada contador aos CNPJs que ele atende e revise o plano de contas."],
            ["Confira e feche","Classifique as partidas, confira os livros e exporte os relatórios. Os saldos bancários ficam intactos."],
          ].map(([rotulo,desc],i)=><div key={rotulo} className="flex items-start gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-bold text-oliva-escura">{i+1}</span><div><h3 className="text-sm font-semibold">{rotulo}</h3><p className={dica}>{desc}</p></div></div>)}
        </Card>
      </div>:<Card className="p-6"><h2 className="font-bold">Nenhuma empresa liberada para você</h2><p className={dica}>Solicite ao administrador o vínculo com o CNPJ em Contabilidade → Configuração.</p></Card>}
    </div>;
  }
  const mes=mesSolicitado<ep.inicio?ep.inicio:mesSolicitado;
  const href=(a:Aba,extra:Record<string,string>={})=>"/contabilidade?"+new URLSearchParams({empresa:ep.id,mes,aba:a,...extra});
  if(ler("aba")==="grupos"){
    if(!admin||!podeEditarContabilidade(p))notFound();
    const painel=await prisma.$transaction(tx=>painelDistribuicao(tx),{timeout:45000});
    return <div className="space-y-4">
      <PageHeader titulo="Contabilidade" descricao="Distribua os lançamentos de todas as competências por CNPJ."/>
      {aviso}
      <Card className="overflow-hidden">
        <nav aria-label="Contabilidade" className="flex flex-wrap gap-1 p-2">
          {(Object.keys(abas) as Aba[]).map(a=><Link prefetch={false} href={href(a)} key={a} className={abaLink(a==="grupos")} aria-current={a==="grupos"?"page":undefined}>{abas[a]}</Link>)}
        </nav>
      </Card>
      <DistribuicaoCnpj key={painel.versao} painel={painel} empresas={empresas} empresa={ep.id} mes={mes} acao={salvarContabil}/>
    </div>;
  }
  const e=await prisma.$transaction(tx=>consultar(tx,p,ep.id,mes),{timeout:45000});
  const aba:Aba=Object.hasOwn(abas,ler("aba"))?ler("aba") as Aba:e.fechado?"livros":admin&&e.distribuir.length?"distribuir":"classificar";
  if(aba==="distribuir"&&!admin)notFound();
  const referencia=aba==="distribuir"?ler("referencia").slice(0,60):"";
  const livro:Livro=Object.hasOwn(relatorios,ler("livro"))?ler("livro") as Livro:"diario";
  const conta=livro==="razao"&&e.contas.some(c=>c.codigo===ler("conta"))?ler("conta"):"";
  const editar=podeEditarContabilidade(p)&&!e.fechado&&!e.restricao;
  const exportar=podeExportarContabilidade(p);
  const nomes=aba==="fechar"?await prisma.usuario.findMany({where:{id:{in:[...new Set(e.eventos.map(x=>x.usuarioId))]}},select:{id:true,nome:true}}):[];
  const usuarios=admin&&aba==="configurar"?await prisma.usuario.findMany({where:{perfil:"CONTABILIDADE"},select:{
    id:true,nome:true,perfil:true,ativo:true,acessoGlobal:true,permissoesExtras:true,permissoesNegadas:true,
    papelAcesso:{select:{ativo:true,permissoes:true}},regrasAcesso:{select:{tipo:true,recursoId:true,efeito:true}},
  },orderBy:{nome:"asc"}}):[];
  const acessos=admin&&aba==="configurar"?await prisma.acessoContabil.findMany({where:{empresaId:ep.id}}):[];
  const quantos=e.confirmadas.filter(x=>x.data.startsWith(mes)).length;
  const livroUrl=(formato:string)=>"/api/contabilidade?"+new URLSearchParams({empresa:ep.id,mes,livro,conta,formato});
  return <div className="space-y-4">
    <PageHeader titulo="Contabilidade" descricao="Confira lançamentos, prepare os livros e feche o mês de cada empresa."/>
    {aviso}
    <Card className="overflow-hidden">
      <div className={faixas+" p-4"}>
        <form className="flex min-w-0 flex-wrap items-end gap-3 text-xs font-semibold" action="/contabilidade">
          <label className="min-w-0 flex-auto">Empresa
            <select name="empresa" className={inputBase+" mt-1 block w-full max-w-lg"} defaultValue={ep.id}>
              {empresas.map(x=><option value={x.id} key={x.id}>{x.nome} · {formatarCnpj(x.cnpj)}</option>)}
            </select>
          </label>
          <label>Competência<input className={inputBase+" mt-1 block w-full"} name="mes" type="month" required defaultValue={mes}/></label>
          <input type="hidden" name="aba" value={aba}/><input type="hidden" name="livro" value={livro}/>
          {referencia&&<input type="hidden" name="referencia" value={referencia}/>}
          <button className={btnSecundario}>Abrir mês</button>
        </form>
        <div className="flex flex-col gap-1 text-[13px]">
          <strong className="text-oliva-escura">{formatarCompetencia(mes)} · {e.fechado?"Fechado":"Em aberto"}</strong>
          <span className="text-tinta-suave">{quantos} {quantos===1?"partida":"partidas"} no livro{!e.fechado&&" · "+e.pendentes+" a classificar"}</span>
        </div>
      </div>
      <nav aria-label="Contabilidade" className="flex flex-wrap gap-1 border-t border-contorno p-2">
        {(Object.keys(abas) as Aba[]).filter(a=>a==="grupos"?admin&&podeEditarContabilidade(p):a!=="distribuir"||admin).map(a=>{
          const n=a==="classificar"?e.pendentes:a==="distribuir"?e.distribuir.length:0;
          return <Link prefetch={false} href={href(a)} key={a} className={abaLink(a===aba)} aria-current={a===aba?"page":undefined}>{a==="configurar"&&!admin?"Plano de contas":abas[a]}
            {!e.fechado&&n>0&&<span className="rounded-full bg-black/10 px-2 text-xs">{n}</span>}</Link>;
        })}
      </nav>
    </Card>
    {mes!==mesSolicitado&&<p className={dica}>O livro desta empresa começa em {formatarCompetencia(ep.inicio)}. Abrimos essa competência.</p>}
    {e.distribuicaoPendente&&<Card nivel="atencao" className="p-4 text-sm">
      Há registros sem CNPJ em {formatarCompetencia(e.distribuicaoPendente)}, após o fechamento. O livro continua preservado.{" "}
      {admin?<><Link className={botao} href={href("distribuir",{mes:e.distribuicaoPendente})}>Conferir os registros</Link>. Se pertencerem a um livro fechado, reabra os meses dessa empresa, começando pelo mais recente.</>:"Peça ao administrador que confira a distribuição antes do próximo fechamento."}
    </Card>}
    {e.divergente&&<Card nivel="atencao" className="p-4 text-sm">O financeiro de {formatarCompetencia(e.divergente)} mudou após o fechamento. O livro fechado está preservado. {admin?<Link className={botao} href={href("fechar",{mes:e.ultimo!})}>Revisar o fechamento mais recente</Link>:"Solicite a revisão ao administrador."}</Card>}
    {e.restricao?<Card className="p-5 text-sm">Consulte o administrador para voltar a acessar os detalhes desta competência.</Card>:<>
      {(aba==="distribuir"||aba==="classificar")&&<>
        <div className={faixas}>
          <div className="min-w-0 max-w-4xl"><h2 className="text-base font-bold">{aba==="distribuir"?"Quais registros pertencem a "+ep.nome+"?":"Classificação de "+ep.nome}</h2>
            <p className={dica}>{aba==="distribuir"?"Aqui estão os itens sem CNPJ. O título, seus rateios e as baixas comprovadas ficam juntos, inclusive em outros meses. Revise a empresa antes de atribuir.":"Selecione registros semelhantes e escolha o débito e o crédito. Revise as sugestões de pagamentos vinculados e as classificações de meses anteriores."}</p>
          </div>
          {aba==="distribuir"?<div className="flex flex-wrap gap-2">
            {editar&&<Link prefetch={false} className={btnPrimario} href={href("grupos")}>Distribuir por grupo</Link>}
            <Link className={btnSecundario} href={href("classificar")}>Ver itens da empresa →</Link>
          </div>:<Link className={btnSecundario} href={href("livros")}>Conferir Diário →</Link>}
        </div>
        {aba==="classificar"&&e.faltaDistribuir&&!e.distribuicaoPendente&&!e.fechado&&<p className="rounded-lg bg-amber-50 p-3 text-[13px] text-amber-900">O administrador ainda precisa concluir a distribuição deste mês. {admin&&<Link href={href("distribuir")} className={botao}>Distribuir agora</Link>}</p>}
        {aba==="classificar"&&e.orfas.length>0&&<Card className="p-4" nivel="atencao">
          <p className="text-sm">{e.orfas.length} classificação(ões) sem origem válida foram retiradas dos totais. Revise e retire as classificações antigas antes de fechar.</p>
          {editar&&e.orfas.map(o=><form action={salvarContabil} key={o.chave} className="mt-2 flex flex-wrap items-center gap-3 text-xs">
            <Campos e={e} mes={mes} comando="limpar" aba="classificar"/>
            <span>{admin?o.referencia:"Classificação indisponível"}</span>
            <button className={btnSecundario} name="item" value={o.chave}>Retirar classificação antiga</button>
          </form>)}
        </Card>}
        <FilaContabil key={aba+e.versao} buscaInicial={referencia} modo={aba} empresa={ep.id} identificacao={ep.nome+" · "+formatarCnpj(ep.cnpj)} contas={e.contas} admin={admin} mes={mes} versao={e.versao} acao={salvarContabil} editavel={editar} itens={aba==="distribuir"?e.distribuir:e.fila}/>
      </>}
      {aba==="ajustes"&&<Ajustes e={e} mes={mes} editar={editar}/>}
      {aba==="fechar"&&<Fechar e={e} mes={mes} permitir={podeFecharContabilidade(p)} nomes={new Map(nomes.map(n=>[n.id,n.nome]))}/>}
      {aba==="configurar"&&<Configurar e={e} mes={mes} admin={admin} usuarios={usuarios.map(u=>({id:u.id,nome:u.nome,habilitado:podeVerContabilidade(montarPolitica(u)),liberado:acessos.some(x=>x.usuarioId===u.id)}))}/>}
      {aba==="livros"&&<>
        <div className={faixas}>
          <form className="flex min-w-0 flex-wrap items-end gap-2 text-xs font-semibold" action="/contabilidade">
            <input type="hidden" name="aba" value="livros"/><input type="hidden" name="empresa" value={ep.id}/><input type="hidden" name="mes" value={mes}/>
            <label>Relatório<select className={inputBase+" mt-1 block"} name="livro" defaultValue={livro}>
              {Object.entries(relatorios).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select></label>
            {livro==="razao"&&<label className="min-w-0">Conta<select name="conta" defaultValue={conta} className={inputBase+" mt-1 block w-full"}><option value="">Todas</option>
              {e.contas.map(c=><option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nome}</option>)}</select></label>}
            <button className={btnPrimario}>Ver relatório</button>
          </form>
          {exportar&&<div className="flex flex-wrap gap-2">{[["pdf","PDF"],["xlsx","Excel"],["csv","CSV"]].map(([f,n])=><a className={btnSecundario} key={f} href={livroUrl(f)} download>Baixar {n}</a>)}</div>}
        </div>
        <p className={dica}>{situacaoLivro(e,mes)}. {exportar&&"Os arquivos incluem todas as páginas e os valores mesmo quando ocultos na tela."}</p>
        <LivroContabil tabela={livros(e.confirmadas,e.contas,mes,conta)[livro]} pagina={Number(ler("pagina"))} hrefPagina={n=>href("livros",{livro,conta,pagina:String(n)})+"#livro-contabil"}/>
      </>}
    </>}
    <p className="text-xs leading-relaxed text-tinta-suave">Livro compartilhado para conferência do escritório. Dados restritos e comissões ficam fora da apuração. O Brisa não transmite a ECD.</p>
  </div>;
}
