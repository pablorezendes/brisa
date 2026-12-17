import Link from "next/link";
import { btnPrimario, btnSecundario, Card, Dinheiro, inputBase, Sigilo } from "@/components/ui";
import { GRUPOS, GRUPO_NOME, type Conta } from "@/lib/contabilidade/tipos";
import { formatarDataCurta } from "@/lib/dominio/periodo";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import type { EstadoContabil } from "@/lib/contabilidade/consulta";
import { mesHoje } from "@/lib/contabilidade/dominio";
import { salvarContabil } from "./actions";

const campo=inputBase+" mt-1 w-full min-w-0 font-normal";
const linha="flex flex-wrap items-center justify-between gap-3 border-b border-contorno py-3 text-[13px] last:border-0";
const form="grid gap-4 text-[13px] font-medium sm:grid-cols-2";
const dica="mt-1 text-[13px] leading-relaxed text-tinta-suave";
type Base={e:EstadoContabil;mes:string};
export function Campos({e,mes,comando,aba}:{comando:string;aba:string}&Base){
  return <>
    <input type="hidden" name="empresa" value={e.empresa.id}/>
    <input type="hidden" name="mes" value={mes}/>
    <input type="hidden" name="versao" value={e.versao}/>
    <input type="hidden" name="comando" value={comando}/>
    <input type="hidden" name="aba" value={aba}/>
  </>;
}
export function Cadastro({mes,empresa}:{mes:string;empresa?:string}){
  return <form action={salvarContabil} className={form+" mt-4"}>
    <input type="hidden" name="comando" value="empresa"/>
    <input type="hidden" name="aba" value="configurar"/>
    <input type="hidden" name="empresa" value={empresa||""}/>
    <label className="sm:col-span-2">Razão social<input autoComplete="organization" name="nome" className={campo} required minLength={2} maxLength={120} placeholder="Como consta no cadastro da empresa"/></label>
    <label>CNPJ<input name="cnpj" required maxLength={18} className={campo+" uppercase"} placeholder="00.000.000/0000-00"/></label>
    <label>Primeira competência<input name="mes" required type="month" min="1900-01" max={mesHoje()} defaultValue={mes} className={campo}/></label>
    <p className="sm:col-span-2 text-xs font-normal leading-relaxed text-tinta-suave">Escolha o primeiro mês que será escriturado. Traga os saldos anteriores como abertura em Ajustes. Os fechamentos seguem a ordem dos meses. O CNPJ e o mês inicial ficam fixos.</p>
    <div><button className={btnPrimario}>Criar livro da empresa</button></div>
  </form>;
}

export function Configurar({e,mes,admin,usuarios}:{admin:boolean;usuarios:{id:string;nome:string;liberado:boolean;habilitado:boolean}[]}&Base){
  return <div className="grid items-start gap-4 xl:grid-cols-2">
    {admin&&<div className="space-y-4">
      <Card className="p-5"><h2 className="font-bold">Acesso ao CNPJ selecionado</h2>
        <p className={dica}>Em <Link className="underline" href="/configuracoes/acessos">Usuários e permissões</Link>, escolha o perfil Contabilidade e libere as ações de classificar e fechar. Para acesso só aos livros, desative o acesso global, deixe a carteira sem regras e bloqueie “Consultar carteira autorizada”. Aqui, libere cada CNPJ atendido pelo contador.</p>
        {usuarios.length===0&&<p className="mt-4 text-sm">Ainda não há usuários com perfil Contabilidade.</p>}
        {usuarios.map(u=><form className={linha} key={u.id} action={salvarContabil}>
          <Campos e={e} mes={mes} comando="acesso" aba="configurar"/>
          <input type="hidden" name="usuario" value={u.id}/>
          <div className="min-w-0"><strong>{u.nome}</strong><p className="text-xs text-tinta-suave">{!u.habilitado?"Verifique perfil e permissões":u.liberado?"Acesso liberado":"Sem vínculo"}</p></div>
          <button className={btnSecundario} name="permitir" value={u.liberado?"nao":"sim"} disabled={!u.habilitado&&!u.liberado}>{u.liberado?"Revogar acesso":"Liberar neste CNPJ"}</button>
        </form>)}
      </Card>
      <Card className="p-5"><details><summary className="cursor-pointer text-sm font-bold text-oliva-escura">+ Cadastrar outra empresa</summary><Cadastro mes={mes} empresa={e.empresa.id}/></details></Card>
    </div>}
    <Card className="min-w-0 p-5">
      <h2 className="font-bold">Plano de contas</h2>
      <p className={dica}>Revise a estrutura inicial com o contador. Cada CNPJ tem seu próprio plano. Inativar uma conta preserva o histórico.</p>
      {admin&&!e.fechado&&<details className="my-3 rounded-lg border border-contorno p-3"><summary className="cursor-pointer text-[13px] font-semibold text-oliva-escura">+ Nova conta contábil</summary>
        <form className={form+" mt-3"} action={salvarContabil}>
          <Campos e={e} mes={mes} comando="conta" aba="configurar"/>
          <label>Código<input className={campo} name="codigo" required placeholder="Ex. 1.01.001" maxLength={24}/></label>
          <label>Grupo<select className={campo} name="grupo" required>{GRUPOS.map(g=><option key={g} value={g}>{GRUPO_NOME[g]}</option>)}</select></label>
          <label className="sm:col-span-2">Nome<input name="nome" className={campo} required minLength={2} maxLength={80}/></label>
          <div><button className={btnPrimario}>Salvar conta</button></div>
        </form></details>}
      {GRUPOS.map(g=><div key={g} className="mt-4"><h3 className="rounded bg-slate-50 p-2 text-xs font-bold text-tinta-suave">{GRUPO_NOME[g]}</h3>
        {e.contas.filter(c=>c.grupo===g).map(c=><div key={c.codigo} className={linha}>
          <span><strong className="mr-2 font-mono">{c.codigo}</strong>{c.nome}{!c.ativa&&" · Inativa"}</span>
          {admin&&!e.fechado&&<form action={salvarContabil}><Campos e={e} mes={mes} comando="alternar" aba="configurar"/>
            <button className="text-xs font-semibold text-oliva-escura underline" name="codigo" value={c.codigo}>{c.ativa?"Inativar":"Reativar"}</button>
          </form>}
        </div>)}</div>)}
    </Card>
  </div>;
}

function Plano({nome,rotulo,contas}:{nome:string;rotulo:string;contas:Conta[]}){
  return <label className="min-w-0">{rotulo}<select className={campo} name={nome} required defaultValue=""><option value="">Selecione uma conta</option>
    {contas.filter(c=>c.ativa).map(c=><option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nome}</option>)}
  </select></label>;
}
export function Ajustes({e,mes,editar}:Base&{editar:boolean}){
  const data=mes+"-01";
  const anteriores=[...e.porId.values()].filter(p=>!p.assinatura&&!p.estornoDe&&!e.estornadas.has(p.chave)&&p.mes<mes);
  return <div className="grid items-start gap-4 xl:grid-cols-2">
    {editar&&<Card className="p-5">
      <h2 className="font-bold">Novo lançamento contábil</h2>
      <p className={dica}>Use para ajustes como depreciação ou saldos de abertura. Para registrar pagamentos ou recebimentos, use o Financeiro. Não copie valores já classificados.</p>
      <form action={salvarContabil} className={form+" mt-4"}>
        <Campos e={e} mes={mes} aba="ajustes" comando="manual"/>
        <label>Data<input className={campo} type="date" required name="data" defaultValue={data}/></label>
        <label>Valor (R$)<input className={campo} name="valor" inputMode="decimal" required placeholder="0,00"/></label>
        <Plano nome="debito" rotulo="Débito" contas={e.contas}/><Plano nome="credito" rotulo="Crédito" contas={e.contas}/>
        <label>Documento ou referência<input className={campo} required name="referencia" maxLength={64}/></label>
        <label>Centro de custo (opcional)<input className={campo} name="centro" maxLength={80}/></label>
        <label className="sm:col-span-2">Histórico<input className={campo} name="historico" required minLength={5} maxLength={220} placeholder="Descreva o motivo do lançamento"/></label>
        {mes===e.empresa.inicio&&<label className="sm:col-span-2"><input type="checkbox" name="abertura" value="sim"/> Saldo de abertura no dia 1º, entre contas patrimoniais</label>}
        <div><button className={btnPrimario}>Registrar no livro</button></div>
      </form>
    </Card>}
    <Card className="p-5">
      <h2 className="font-bold">Ajustes de {formatarCompetencia(mes)}</h2>
      <p className={dica}>Um estorno inverte débito e crédito e preserva a partida original.</p>
      {!e.manuais.length&&<p className="mt-4 text-sm">Nenhum ajuste nesta competência.</p>}
      {[e.manuais,anteriores].map((lista,i)=> !i||editar&&lista.length?<section key={i}>
        {i===1&&<h3 className="mt-5 text-sm font-semibold">Ajustes anteriores disponíveis para estorno</h3>}
        {lista.map(p=><div className={linha} key={p.chave}><div>
          <p className="font-semibold">{p.historico} · <Dinheiro centavos={p.valor}/></p>
          <p className="text-xs text-tinta-suave">{formatarDataCurta(p.data)} · {p.referencia} · D {p.debito} / C {p.credito}{e.estornadas.has(p.chave)?" · Estornado":""}</p></div>
          {editar&&!p.estornoDe&&!e.estornadas.has(p.chave)&&<details className="w-full">
            <summary className="cursor-pointer text-xs font-semibold text-oliva-escura">Estornar ajuste</summary>
            <form action={salvarContabil} className={form+" mt-3"}>
              <Campos e={e} mes={mes} aba="ajustes" comando="estorno"/><input type="hidden" name="chave" value={p.chave}/>
              <label>Data<input className={campo} type="date" name="data" required defaultValue={i?data:p.data}/></label>
              <label>Motivo<input className={campo} name="historico" required minLength={5} maxLength={220}/></label>
              <div><button className={btnSecundario}>Confirmar estorno</button></div>
            </form>
          </details>}
        </div>)}
      </section>:null)}
    </Card>
  </div>;
}

export function Fechar({e,mes,permitir,nomes}:Base&{permitir:boolean;nomes:Map<string,string>}){
  const bloqueio=e.faltaDistribuir||!!e.pendentes||!!e.divergente||mes!==e.seguinte||mes>mesHoje();
  const voltar=(m:string)=>"/contabilidade?empresa="+e.empresa.id+"&mes="+m+"&aba=fechar";
  return <div className="grid items-start gap-4 xl:grid-cols-2">
    <Card className="p-5">
      <h2 className="font-bold">{e.fechado?"Mês encerrado":"Conferência de "+formatarCompetencia(mes)}</h2>
      <p className={dica}>O fechamento bloqueia edições neste livro. O Financeiro continua funcionando e uma mudança na origem gera aviso para revisão.</p>
      {!e.fechado&&<>
        {[
          ["Distribuição entre empresas",e.faltaDistribuir?"Pendente com o administrador":"Concluída"],
          ["Classificação",e.pendentes?e.pendentes+" pendentes":"Concluída"],
          ["Partidas no mês",e.confirmadas.filter(p=>p.data.startsWith(mes)).length],
        ].map(([label,valor])=><div className={linha} key={label}><span>{label}</span><b>{valor}</b></div>)}
        {mes!==e.seguinte&&<Link className="my-3 block text-sm font-semibold text-oliva-escura underline" href={voltar(e.seguinte)}>Fechar primeiro {formatarCompetencia(e.seguinte)}</Link>}
        {mes>mesHoje()&&<p className={dica}>Competências futuras ainda não podem ser fechadas.</p>}
        {permitir&&<form action={salvarContabil} className="mt-4 space-y-4">
          <Campos e={e} mes={mes} comando="fechar" aba="fechar"/>
          <label className="block text-sm"><input type="checkbox" required name="confirmar" value="sim" disabled={bloqueio}/> Conferi os saldos, a classificação e os documentos do mês no livro compartilhado desta empresa.</label>
          <button className={btnPrimario} disabled={bloqueio}>Fechar competência</button>
        </form>}
      </>}
      {e.fechado&&permitir&&(mes===e.ultimo?
        <form className="mt-4 space-y-3" action={salvarContabil}><Campos e={e} mes={mes} comando="reabrir" aba="fechar"/>
          <label className="text-sm">Motivo da reabertura<input required name="motivo" minLength={6} maxLength={250} className={campo}/></label>
          <button className={btnSecundario}>Reabrir competência</button>
        </form>:<Link className={btnSecundario+" mt-4"} href={voltar(e.ultimo!)}>Reabrir primeiro {formatarCompetencia(e.ultimo!)}</Link>)}
      {!permitir&&<p className={dica}>O fechamento exige permissão específica do administrador.</p>}
    </Card>
    <Card className="p-5">
      <h2 className="font-bold">Histórico do mês</h2>
      <p className={dica}>Últimas 40 ações registradas para esta empresa.</p>
      {e.eventos.map(ev=><div key={ev.id} className={linha}><div>
        <p>{ev.detalhe}</p>
        <p className="mt-1 text-xs text-tinta-suave"><Sigilo>{nomes.get(ev.usuarioId)||"Usuário do Brisa"}</Sigilo> · {ev.criadoEm.toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</p>
      </div></div>)}
      {!e.eventos.length&&<p className={dica}>Nenhuma ação registrada neste mês.</p>}
    </Card>
  </div>;
}
