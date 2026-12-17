import "server-only";
import type { Prisma } from "@prisma/client";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { assinatura, chave, cnpjValido, grupo, hash, validar } from "./dominio";
import { lerFatos } from "./fontes";
import type { Fato, PainelDistribuicao } from "./tipos";

type Tx = Prisma.TransactionClient;
type Vinculo = {grupo: string; empresaId: string; regraId: string};
type Linha = PainelDistribuicao["grupos"][number];
type Conjunto = Linha & {origens: string[]};
const SEM = "Sem empreendimento";
const normal = (s:string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toUpperCase();
const entidades: Record<string,string> = {
  aacute:"á", eacute:"é", iacute:"í", oacute:"ó", uacute:"ú", agrave:"à", ccedil:"ç",
  atilde:"ã", otilde:"õ", acirc:"â", ecirc:"ê", ocirc:"ô", uuml:"ü", amp:"&", nbsp:" ",
};

// O plano legado usa indentação de árvore e entidades HTML. Nunca usar histórico livre.
function planoLegado(s:string|null|undefined) {
  const t=(s??"").replace(/&([a-z]+);/gi,(v,k:string)=>entidades[k.toLowerCase()]??v)
    .replace(/^(?:\s*-\s+)+/,"").replace(/^\[\s*(.+?)\s*\]$/,"$1").trim().replace(/\s+/g," ");
  return t.length<=100 && !/@|:\/\/|^[=+\-]|&\w+;|[\x00-\x1f]/.test(t)
    && t.replace(/\D/g,"").length<4 && !contemComissaoRestrita(t) ? t : "";
}

// Agrupador visual da categoria importada. A chave conserva o rótulo completo,
// inclusive quando o centro de custo não veio preenchido no Widesys.
function indicado(categoria:string) {
  const s=normal(categoria);
  const rotulos:[RegExp,string][]=[
    [/\bAIRBNB\b/,"AIRBNB"], [/\bLAURA CENTER\b/,"Laura Center"],
    [/\bJ\.?\s*CAMARGO\b/,"J. Camargo"], [/\b(?:EDF?\.?|EDIFICIO)\s+ROBERTA\b/,"Ed. Roberta"],
    [/\bPIO XII\b/,"Pio XII"], [/ARMANDO DE GODOY\b/,"Armando de Godoy"],
    [/\bCHACARA RIVIERA\b/,"Chácara Riviera"], [/\bCASA COIMBRA\b/,"Casa Coimbra"],
    [/\bNEXTRON\b/,"Nextron"],
  ];
  const nomes=rotulos.filter(([re])=>re.test(s));
  return nomes.length===1?nomes[0][1]:SEM;
}

async function contexto(tx:Tx) {
  const [empresas,origens,regras,excecoes,fechados,partidas,titulos,movimentos,baixas,documentos,pessoas,contratos]=await Promise.all([
    tx.empresaContabil.findMany({select:{id:true,cnpj:true,inicio:true,nome:true},orderBy:{id:"asc"}}),
    tx.origemContabil.findMany(),
    tx.regraDistribuicaoContabil.findMany({orderBy:{id:"asc"}}),
    tx.excecaoDistribuicaoContabil.findMany({select:{grupo:true}}),
    tx.periodoContabil.findMany({where:{fechado:true},select:{empresaId:true,mes:true}}),
    tx.partidaContabil.findMany({where:{grupo:{not:null}},select:{grupo:true}}),
    tx.tituloFinanceiroLegado.findMany({where:{origem:"WIDESYS"},select:{
      id:true,natureza:true,contratoLegadoId:true,contrapartePapelOrigem:true,pessoaLegadoId:true,planoContaRotulo:true,snapshotHash:true,
    }}),
    tx.movimentoFinanceiroLegado.findMany({where:{origem:"WIDESYS"},select:{
      id:true,legadoId:true,tituloLegadoId:true,planoContaRotulo:true,
    }}),
    tx.baixaFinanceiraLegado.findMany({where:{origem:"WIDESYS",movimentoLegadoId:{not:null},estornada:false,statusImportacao:"STAGING"},select:{movimentoLegadoId:true}}),
    tx.despesaDocumento.findMany({select:{
      id:true,origemChave:true,origemHash:true,tomadorDocumento:true,destinoCusto:true,statusRateio:true,total:true,
      rateios:{select:{valor:true,empreendimento:{select:{ativo:true,nome:true}}}},
    }}),
    tx.pessoa.findMany({where:{origem:"WIDESYS",ativo:true,papeis:{some:{papel:"PROPRIETARIO"}}},select:{legadoId:true,cpfCnpj:true}}),
    tx.contratoLegado.findMany({where:{origem:"WIDESYS",statusImportacao:"STAGING"},select:{
      legadoId:true,partes:{where:{papel:"PROPRIETARIO",origem:"WIDESYS"},select:{pessoaLegadoId:true,percentual:true,statusImportacao:true}},
    }}),
  ]);
  const ultimo=new Map<string,string>();
  for(const f of fechados)if((ultimo.get(f.empresaId)??"")<f.mes)ultimo.set(f.empresaId,f.mes);
  return {
    empresas,origens,regras,ultimo,
    excecoes:new Set(excecoes.map(x=>x.grupo)), classificados:new Set(partidas.map(x=>x.grupo)),
    titulos:new Map(titulos.map(x=>["WIDESYS:"+x.natureza+":"+x.id,x])),
    movimentos:new Map(movimentos.map(x=>["WIDESYS:MOVIMENTO:"+x.id,x])),
    baixas:new Set(baixas.map(x=>x.movimentoLegadoId)),
    documentos:new Map(documentos.map(x=>[x.origemChave??"BRISA:PAGAR:"+x.id,x])),
    proprietarios:new Map(pessoas.map(x=>[x.legadoId,x.cpfCnpj?.replace(/\D/g,"")])),
    contratos:new Map(contratos.map(x=>[x.legadoId,x.partes])),
  };
}
type Contexto=Awaited<ReturnType<typeof contexto>>;

function descrever(ctx:Contexto,g:string,fs:Fato[]) {
  if(ctx.excecoes.has(g))return "Devolvido para escolha individual";
  if(ctx.classificados.has(g))return "Já existe classificação sem vínculo";
  const raiz=fs[0].grupo||fs[0].chave;
  const t=ctx.titulos.get(raiz), m=ctx.movimentos.get(raiz), doc=ctx.documentos.get(raiz);
  const principais=fs.filter(x=>x.tipo==="RECEBER"||x.tipo==="PAGAR");
  if(!principais.length&&(!raiz.includes(":MOVIMENTO:")||m?.tituloLegadoId||m&&ctx.baixas.has(m.legadoId)))
    return "Movimento com vínculo a confirmar";
  const bases=principais.length?principais:fs;
  if(new Set(bases.map(x=>normal(x.centro))).size>1||new Set(bases.map(x=>normal(x.categoria))).size>1)
    return "Rateio com vários empreendimentos ou categorias";
  const f=bases[0];
  const categoria=f.categoria||planoLegado(m?.planoContaRotulo??t?.planoContaRotulo)
    ||(f.origem==="BRISA"&&f.tipo==="RECEBER"&&f.centro?"Conta a receber":"");
  if(!categoria||contemComissaoRestrita(categoria))return "Categoria não identificada";
  const centro=f.centro.trim();
  const empreendimento=centro||indicado(categoria);
  if(doc?.destinoCusto==="EMPREENDIMENTOS"){
    if(doc.statusRateio!=="CONFERIDO")return "Rateio incompleto";
    if(!principais.every(x=>x.centro)){
      // Uma nova captura pode invalidar o detalhamento local. Usar apenas a
      // categoria vigente, se o único destino anterior também a confirmar.
      // Não reativar o rateio nem alterar a competência ou o valor financeiro.
      const antigo=doc.rateios[0];
      if(!t||t.snapshotHash===doc.origemHash||centro||doc.rateios.length!==1||!antigo?.empreendimento.ativo||
        antigo.valor!==f.valor||doc.total!==f.valor||empreendimento===SEM)
        return "Rateio anterior a confirmar";
      const nome=normal(antigo.empreendimento.nome).replace(/[^A-Z0-9]/g,"");
      if(nome!==normal(empreendimento).replace(/[^A-Z0-9]/g,""))return "Empreendimento anterior difere da categoria atual";
    }
  }
  const inicio=fs[0].data.slice(0,7), fim=fs[fs.length-1].data.slice(0,7);
  let permitidas=ctx.empresas.filter(e=>inicio>=e.inicio&&inicio>(ctx.ultimo.get(e.id)??""));
  if(!permitidas.length)return "Competência fechada ou anterior aos livros";
  if(doc?.tomadorDocumento?.trim()){
    let cnpj:string;
    try{cnpj=cnpjValido(doc.tomadorDocumento);}catch{return "Documento do tomador a confirmar";}
    permitidas=permitidas.filter(e=>e.cnpj===cnpj);
    if(!permitidas.length)return "CNPJ do tomador sem livro disponível";
  }
  if(t?.contratoLegadoId){
    const partes=ctx.contratos.get(t.contratoLegadoId)??[];
    const unicos=partes.filter(x=>Number(x.percentual)===100);
    if(unicos.length!==1||partes.some(x=>x.statusImportacao!=="STAGING"||! /^(100|0)(\.0+)?$/.test(x.percentual??"")))
      return "Participação no contrato a confirmar";
    const dono=unicos[0].pessoaLegadoId;
    if(!dono||t.contrapartePapelOrigem==="PROPRIETARIO"&&t.pessoaLegadoId!==dono)return "Proprietário e contrato divergentes";
    permitidas=permitidas.filter(e=>e.cnpj===ctx.proprietarios.get(dono));
    if(!permitidas.length)return "Proprietário do contrato sem livro compatível";
  }
  if(t?.contrapartePapelOrigem==="PROPRIETARIO"&&!t.contratoLegadoId){
    const nome=normal(categoria);
    const empresa=ctx.empresas.find(e=>e.cnpj===ctx.proprietarios.get(t.pessoaLegadoId??""));
    if(!empresa||/\bBRISA\b/.test(nome)&&!/\bBRISA\b/.test(normal(empresa.nome))
      ||/\bIRMAOS UNIDOS\b/.test(nome)&&!/\bIRMAOS UNIDOS\b/.test(normal(empresa.nome)))
      return "Categoria e proprietário divergentes";
    permitidas=permitidas.filter(e=>e.id===empresa.id);
    if(!permitidas.length)return "Proprietário sem livro compatível";
  }
  // Um centro vazio não é curinga. Um centro cadastrado posteriormente
  // precisa da sua própria decisão se só existia o rótulo da categoria.
  const id=hash(["distribuicao-v1",normal(centro),normal(categoria)]);
  return {id,empreendimento,categoria,pelaCategoria:!centro&&empreendimento!==SEM,inicio,fim,referencia:f.referencia,permitidas:permitidas.map(e=>e.id)};
}

async function preparar(tx:Tx) {
  const ctx=await contexto(tx);
  const fatos=await lerFatos(tx,"2100-12",new Set(ctx.empresas.map(e=>e.cnpj)));
  const porGrupo=new Map<string,Fato[]>(), vistos=new Set<string>();
  const jaVinculados=new Set(ctx.origens.map(x=>x.grupo));
  const regras=new Map(ctx.regras.map(x=>[x.id,x]));
  const totais=new Map<string,number>();
  for(const f of fatos){
    const k=chave(f);
    validar(!vistos.has(k),"O financeiro trouxe um lançamento repetido. Atualize a lista.");
    vistos.add(k);
    const g=grupo(f);
    const lista=porGrupo.get(g)??[];
    lista.push(f);
    porGrupo.set(g,lista);
  }
  for(const o of ctx.origens){
    if(o.regraId&&regras.get(o.regraId)?.empresaId===o.empresaId&&porGrupo.has(o.grupo))
      totais.set(o.regraId,(totais.get(o.regraId)??0)+1);
  }
  const pendentes=new Map<string,Conjunto>(), automaticos=new Map<string,Vinculo>();
  const duvidas:PainelDistribuicao["excecoes"]=[];
  function revisar(motivo:string,mes:string,referencia:string) {
    duvidas.push({motivo,mes,referencia,quantidade:1});
  }
  for(const [g,fs] of porGrupo) {
    if(jaVinculados.has(g))continue;
    if(fs.some(f=>contemComissaoRestrita([f.categoria,f.centro,f.conta,f.historico,f.referencia])))continue;
    const x=descrever(ctx,g,fs);
    if(typeof x==="string"){
      const alvo=fs.find(f=>f.tipo==="PAGAR"||f.tipo==="RECEBER")??fs[0];
      revisar(x,alvo.data.slice(0,7),alvo.referencia);
      continue;
    }
    const regra=regras.get(x.id);
    if(regra){
      if(x.permitidas.includes(regra.empresaId)){
        automaticos.set(g,{grupo:g,empresaId:regra.empresaId,regraId:regra.id});
        totais.set(x.id,(totais.get(x.id)??0)+1);
      }else revisar("A regra conflita com o CNPJ ou a competência",x.inicio,fs[0].referencia);
      continue;
    }
    const linha:Conjunto=pendentes.get(x.id)??{
      id:x.id,empreendimento:x.empreendimento,categoria:x.categoria,pelaCategoria:x.pelaCategoria,quantidade:0,inicio:x.inicio,
      fim:x.fim,permitidas:x.permitidas,exemplos:[],origens:[],
    };
    linha.quantidade++;
    linha.origens.push(g);
    if(x.fim>linha.fim)linha.fim=x.fim;
    if(linha.exemplos.length<3)linha.exemplos.push(x.referencia);
    linha.permitidas=linha.permitidas.filter(id=>x.permitidas.includes(id));
    pendentes.set(x.id,linha);
  }
  const grupos:Linha[]=[];
  for(const x of pendentes.values()){
    if(!x.permitidas.length){
      for(const g of x.origens){
        const f=porGrupo.get(g)![0];
        revisar("Mesma categoria com CNPJs incompatíveis",f.data.slice(0,7),f.referencia);
      }
      continue;
    }
    grupos.push({id:x.id,empreendimento:x.empreendimento,categoria:x.categoria,pelaCategoria:x.pelaCategoria,
      quantidade:x.quantidade,inicio:x.inicio,fim:x.fim,exemplos:x.exemplos,permitidas:x.permitidas});
  }
  const painel:PainelDistribuicao={
    versao:hash([ctx.empresas,ctx.regras,Array.from(pendentes.values()),Array.from(automaticos.values()),fatos.map(assinatura),
      ctx.origens.map(o=>[o.grupo,o.empresaId]).sort()]),
    grupos:grupos.sort((a,b)=>b.quantidade-a.quantidade||a.categoria.localeCompare(b.categoria,"pt-BR")),
    regras:ctx.regras.map(({id,empresaId,empreendimento,categoria,pelaCategoria})=>({id,empresaId,empreendimento,categoria,pelaCategoria,quantidade:totais.get(id)??0}))
      .sort((a,b)=>a.empreendimento.localeCompare(b.empreendimento,"pt-BR")||a.categoria.localeCompare(b.categoria,"pt-BR")),
    excecoes:duvidas,
  };
  return {painel,pendentes,automaticos,fatos};
}

export async function painelDistribuicao(tx:Tx) {
  return (await preparar(tx)).painel;
}

// Projetar também as novas origens ainda sem escrita contábil. Consultar ou exportar
// não faz mutações. O agrupamento usa todas as competências, mesmo se a baixa veio antes.
export async function fatosDoLivro(tx:Tx,mes:string,cnpj:string) {
  if(!await tx.regraDistribuicaoContabil.count()){
    return {fatos:await lerFatos(tx,mes,new Set([cnpj])),automaticos:new Map<string,Vinculo>()};
  }
  const {fatos,automaticos}=await preparar(tx);
  const periodo=fatos.filter(f=>f.data.slice(0,7)<=mes);
  for(const f of periodo)if(f.cnpjSugerido!==cnpj)delete f.cnpjSugerido;
  return {fatos:periodo,automaticos};
}

export async function gravarVinculos(tx:Tx,dados:Vinculo[]) {
  for(let i=0;i<dados.length;i+=200){
    const lote=dados.slice(i,i+200);
    const gravados=await tx.origemContabil.createMany({data:lote});
    validar(gravados.count===lote.length,"Os vínculos mudaram. Atualize e confira o lote.");
  }
}

function lerEscolhas(s:string) {
  let escolhas:unknown;
  try{escolhas=JSON.parse(s);}catch{escolhas=null;}
  validar(Array.isArray(escolhas)&&escolhas.length>0&&escolhas.length<=500&&
    escolhas.every(x=>x&&typeof x.id==="string"&&typeof x.empresaId==="string")&&
    new Set(escolhas.map(x=>x.id)).size===escolhas.length,"Escolha uma única empresa por categoria e empreendimento.");
  return escolhas as {id:string;empresaId:string}[];
}

export async function alterarDistribuicao(tx:Tx,usuarioId:string,mes:string,campo:(k:string)=>string) {
  validar(campo("confirmar")==="sim","Confira o destino e confirme a ação.");
  const {painel,pendentes,automaticos}=await preparar(tx);
  validar(campo("versao")===painel.versao,"As pendências ou regras mudaram. Confira a lista atualizada antes de salvar.");
  const acao=campo("comando");
  const registrar=(empresaId:string,detalhe:string,dados:unknown)=>tx.eventoContabil.create({
    data:{usuarioId,empresaId,mes,acao,detalhe,dados:JSON.stringify(dados)},
  });
  if(acao==="desativarRegra"){
    const id=campo("regra"), regra=painel.regras.find(r=>r.id===id);
    validar(regra,"Regra não encontrada.");
    const atuais=[...automaticos.values()].filter(x=>x.regraId===id);
    await gravarVinculos(tx,atuais);
    await tx.regraDistribuicaoContabil.delete({where:{id}});
    const detalhe="Regra desativada. Os vínculos existentes foram preservados.";
    await registrar(regra.empresaId,detalhe,{regra,grupos:atuais.map(x=>x.grupo)});
    return detalhe;
  }
  validar(acao==="salvarRegras","Ação inválida.");
  const escolhas=lerEscolhas(campo("escolhas"));
  const novas=escolhas.map(({id,empresaId})=>{
    const x=pendentes.get(id);
    validar(x&&x.permitidas.includes(empresaId),"Escolha um livro disponível para todos os lançamentos do grupo.");
    return {id,empresaId,usuarioId,empreendimento:x.empreendimento,categoria:x.categoria,pelaCategoria:x.pelaCategoria};
  });
  const vinculos=novas.flatMap(r=>pendentes.get(r.id)!.origens.map(grupo=>({grupo,empresaId:r.empresaId,regraId:r.id})));
  for(let i=0;i<novas.length;i+=100)await tx.regraDistribuicaoContabil.createMany({data:novas.slice(i,i+100)});
  await gravarVinculos(tx,vinculos);
  for(const id of new Set(novas.map(r=>r.empresaId))){
    const regras=novas.filter(r=>r.empresaId===id), grupos=vinculos.filter(x=>x.empresaId===id);
    await registrar(id,"Distribuição por empreendimento e categoria concluída. Vínculos registrados neste livro: "+grupos.length+".",{regras,grupos});
  }
  return (vinculos.length===1?"1 vínculo criado":vinculos.length+" vínculos criados")+" e "+
    (novas.length===1?"1 regra ativada.":novas.length+" regras ativadas.")+" Os próximos lançamentos compatíveis seguirão essas escolhas.";
}
