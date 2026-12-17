import type { Prisma } from "@prisma/client";
import { montarPolitica, podeVerContabilidade, type PoliticaAcesso } from "../acesso/politica";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { fatosDoLivro } from "./distribuicao";
import { assinatura, chave, grupo, hash, paraLivro, periodo, proximo, sugerir, validar } from "./dominio";
import { GRUPOS, type Conta, type Fato, type ItemFila, type Partida } from "./tipos";

type Tx = Prisma.TransactionClient;
export async function politicaAtual(tx:Tx, usuarioId:string) {
  const u=await tx.usuario.findUnique({where:{id:usuarioId},select:{
    id:true,perfil:true,ativo:true,acessoGlobal:true,permissoesExtras:true,permissoesNegadas:true,
    papelAcesso:{select:{ativo:true,permissoes:true}},regrasAcesso:{select:{tipo:true,recursoId:true,efeito:true}},
  }});
  validar(u,"Sessão indisponível.");
  const p=montarPolitica(u);
  validar(podeVerContabilidade(p),"Sem acesso à contabilidade.");
  return p;
}

export async function empresasVisiveis(tx:Tx,p:PoliticaAcesso) {
  validar(podeVerContabilidade(p),"Sem acesso à contabilidade.");
  return tx.empresaContabil.findMany({
    where:p.perfil==="ADMINISTRADOR"?{}:{acessos:{some:{usuarioId:p.usuarioId}}},
    select:{id:true,nome:true,cnpj:true,inicio:true},orderBy:{nome:"asc"},
  });
}

const regra = (f:Fato)=>JSON.stringify([f.tipo,f.vinculo,f.categoria,f.conta]);
export async function consultar(tx:Tx,p:PoliticaAcesso,empresaId:string,mes:string) {
  periodo(mes);
  const empresas=await empresasVisiveis(tx,p);
  const empresa=empresas.find(e=>e.id===empresaId);
  validar(empresa,"Empresa não autorizada.");
  validar(mes>=empresa.inicio,"O período é anterior ao início deste livro.");
  const admin=p.perfil==="ADMINISTRADOR";
  const [plano,donos,partidas,fechados,{fatos,automaticos},eventos]=await Promise.all([
    tx.contaContabil.findMany({where:{empresaId},orderBy:{codigo:"asc"},select:{codigo:true,nome:true,grupo:true,ativa:true}}),
    tx.origemContabil.findMany({select:{grupo:true,empresaId:true}}),
    tx.partidaContabil.findMany({where:{empresaId},orderBy:[{data:"asc"},{chave:"asc"}]}),
    tx.periodoContabil.findMany({where:{empresaId,fechado:true},orderBy:{mes:"asc"},select:{mes:true,assinatura:true,atualizadoEm:true}}),
    fatosDoLivro(tx,mes,empresa.cnpj),
    tx.eventoContabil.findMany({where:{empresaId,mes},orderBy:{criadoEm:"desc"},take:40,
      select:{id:true,acao:true,detalhe:true,criadoEm:true,usuarioId:true}}),
  ]);
  const contas:Conta[]=plano.map(c=>{
    validar(GRUPOS.includes(c.grupo as Conta["grupo"]),"Plano de contas inválido.");
    return {...c,grupo:c.grupo as Conta["grupo"]};
  });
  const dono = new Map(donos.map(d=>[d.grupo,d.empresaId]));
  for(const [g,v] of automaticos)dono.set(g,v.empresaId);
  const disponiveis = new Map<string,Fato>(), desta = new Map<string,Fato>();
  const gruposPorMes = new Map<string,string[]>();
  const antes = new Map<string,Partida|null>();
  const porId = new Map(partidas.map(x=>[x.chave,x]));
  const repetidos = new Set<string>();
  const gruposMes = new Set<string>();
  const semEmpresa = new Set<string>();
  for(const f of fatos) {
    if (f.data.slice(0,7)<empresa.inicio || f.data.slice(0,7)>mes) continue;
    if (contemComissaoRestrita([f.categoria,f.historico,f.centro,f.conta,f.referencia])) continue;
    const g=grupo(f), id=chave(f), d=dono.get(g);
    validar(!repetidos.has(id),"A projeção trouxe o mesmo lançamento duas vezes. Verifique a origem.");
    repetidos.add(id);
    if(!d){
      semEmpresa.add(f.data.slice(0,7));
      if(f.data.startsWith(mes)){
        gruposMes.add(g);
        if(admin) disponiveis.set(id,f);
      }
      continue;
    }
    if(d!==empresaId)continue;
    desta.set(id,f);
    const m=f.data.slice(0,7);
    const lista=gruposPorMes.get(m)??[];
    lista.push(assinatura(f));
    gruposPorMes.set(m,lista);
  }
  const confirmadas:Partida[]=[];
  const manuais:typeof partidas=[];
  const orfas:typeof partidas=[];
  const estornadas=new Set(partidas.map(x=>x.estornoDe).filter(Boolean));
  const fechado=fechados.find(m=>m.mes===mes);
  // A importação de um novo título, ainda sem empresa, não altera o selo de
  // nenhum CNPJ. Mesmo assim, deve ser analisada antes do próximo fechamento.
  const distribuicaoPendente=fechados.find(m=>m.mes<=mes&&semEmpresa.has(m.mes))?.mes;
  const ultimo=fechados.at(-1)?.mes;
  const seguinte=ultimo?proximo(ultimo):empresa.inicio;
  const selo = (m:string)=>hash((gruposPorMes.get(m)??[]).sort());
  const divergente=fechados.find(x=>x.mes<=mes&&selo(x.mes)!==x.assinatura)?.mes;
  const fechadosSet=new Set(fechados.map(f=>f.mes));
  for(const part of partidas) {
    if(part.mes>mes)continue;
    if(part.assinatura){
      const f=desta.get(part.chave);
      if(!f||part.assinatura!==assinatura(f)){
        if(!fechadosSet.has(part.mes)){
          if(part.mes===mes && (!f || !f.data.startsWith(mes))) orfas.push(part);
          continue;
        }
      }else if(f.categoria && part.mes<mes) {
        const k=regra(f), previa=antes.get(k);
        // Categorias com contrapartidas diferentes exigem escolha explícita.
        if(previa===undefined)antes.set(k,part);
        else if(previa && (previa.debito!==part.debito || previa.credito!==part.credito))antes.set(k,null);
      }
    }else if(part.mes===mes)manuais.push(part);
    confirmadas.push(paraLivro(part));
  }
  const vinculados = new Set(partidas.map(x=>x.grupo).filter(Boolean));
  for(const f of desta.values())if(fechadosSet.has(f.data.slice(0,7)))vinculados.add(grupo(f));
  const filas = (map:Map<string,Fato>):ItemFila[]=>[...map].filter(([,f])=>f.data.startsWith(mes)).map(([id,f])=>{
    const existe=porId.get(id);
    const confirmado=!!existe&&existe.assinatura===assinatura(f);
    const previa=antes.get(regra(f));
    const sugestao:[string,string]|undefined=confirmado?[existe.debito,existe.credito]:previa===null?undefined:sugerir(f,contas,previa);
    return {id,grupo:grupo(f),data:f.data,valor:f.valor,referencia:f.referencia,categoria:f.categoria,
      centro:f.centro,historico:f.historico,tipo:f.tipo,conta:f.conta,sugestao,confirmado,
      alterado:!!existe&&!confirmado,sugerida:f.cnpjSugerido===empresa.cnpj,devolucaoBloqueada:vinculados.has(grupo(f))};
  }).sort((a,b)=>a.data.localeCompare(b.data)||a.id.localeCompare(b.id));
  const fila=filas(desta);
  const distribuir=filas(disponiveis);
  const pendentes=fila.filter(i=>!i.confirmado).length+orfas.length;
  const versao=hash([empresaId,mes,plano,ultimo,fechado?.atualizadoEm,eventos[0]?.id,distribuicaoPendente,
    partidas.map(x=>[x.chave,x.assinatura,x.debito,x.credito,x.estornoDe]),selo(mes),divergente,
    admin?Array.from(disponiveis.values(),assinatura).sort():null]);
  const restricao=divergente&&!admin;
  return {empresa,contas,distribuir,fila,fechado,ultimo,seguinte,divergente,restricao,versao,pendentes,
    faltaDistribuir:gruposMes.size>0||!!distribuicaoPendente,distribuicaoPendente, assinatura:selo(mes),confirmadas,manuais,estornadas,orfas,eventos,
    // Mapas internos de revalidação. A página passa somente os itens do CNPJ ao navegador.
    desta,disponiveis,porId,fechadosSet,automaticos};
}
export type EstadoContabil=Awaited<ReturnType<typeof consultar>>;
export function situacaoLivro(e:EstadoContabil,mes:string){
  if(e.divergente)return "Fechamento com alteração posterior no financeiro";
  if(e.distribuicaoPendente)return e.fechado?"Fechado · distribuição posterior pendente":"Prévia parcial · distribuição anterior pendente";
  if(e.fechado)return "Fechado";
  if(e.pendentes||e.faltaDistribuir||mes!==e.seguinte)return "Prévia parcial · somente partidas confirmadas";
  return "Em aberto · aguardando fechamento";
}
