import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { podeEditarContabilidade, podeFecharContabilidade } from "../acesso/politica";
import { dataValida } from "../dominio/periodo";
import { consultar, politicaAtual } from "./consulta";
import { assinatura, cnpjValido, grupo, hash, iniciais, mesHoje, periodo, texto, validar, validarContas, valorEmCentavos } from "./dominio";
import { GRUPOS, type Conta } from "./tipos";
import { livros } from "./livros";
import { alterarDistribuicao, gravarVinculos } from "./distribuicao";

const semAcesso="Seu acesso não permite esta operação.";
const desatualizado="Os dados mudaram. Atualize a tela antes de confirmar.";
export async function executarContabilidade(db:PrismaClient,usuarioId:string,form:FormData) {
  const campo=(nome:string)=>String(form.get(nome)??"").trim();
  const cmd=campo("comando"),mes=periodo(campo("mes"));
  return db.$transaction(async tx=>{
    const p=await politicaAtual(tx,usuarioId);
    const admin=p.perfil==="ADMINISTRADOR";
    let empresaId=campo("empresa");
    const registrar=async (detalhe:string,dados:unknown={})=>{
      await tx.eventoContabil.create({data:{empresaId,mes,usuarioId,acao:cmd,detalhe,dados:JSON.stringify(dados)}});
      return {empresaId,mes,detalhe};
    };
    if(cmd==="empresa"){
      validar(admin,semAcesso);
      validar(mes<=mesHoje(),"A primeira competência deve ser o mês atual ou anterior.");
      const cnpj=cnpjValido(campo("cnpj")), nome=texto(campo("nome"),2,120);
      validar(!await tx.empresaContabil.findUnique({where:{cnpj}}),"Este CNPJ já possui um livro.");
      const criada=await tx.empresaContabil.create({data:{cnpj,nome,inicio:mes,contas:{create:iniciais}}});
      empresaId=criada.id;
      return registrar("Empresa cadastrada com plano inicial.");
    }
    validar(empresaId && empresaId.length<=64,semAcesso);
    if(cmd==="acesso"){
      validar(admin,semAcesso);
      const alvo=campo("usuario"), permitir=campo("permitir")==="sim";
      validar(["sim","nao"].includes(campo("permitir"))&&alvo.length>0,semAcesso);
      if(permitir){
        validar((await politicaAtual(tx,alvo)).perfil==="CONTABILIDADE", "Selecione um contador com acesso aos livros.");
        await tx.acessoContabil.create({data:{empresaId,usuarioId:alvo}});
      }else await tx.acessoContabil.delete({where:{empresaId_usuarioId:{empresaId,usuarioId:alvo}}});
      return registrar(permitir?"Acesso do contador liberado.":"Acesso do contador revogado.",{usuario:alvo});
    }
    validar(podeEditarContabilidade(p),semAcesso);
    if(cmd==="salvarRegras"||cmd==="desativarRegra"){
      validar(admin,semAcesso);
      validar(await tx.empresaContabil.count({where:{id:empresaId}}),semAcesso);
      const detalhe=await alterarDistribuicao(tx,usuarioId,mes,campo);
      return {empresaId,mes,detalhe};
    }
    const e=await consultar(tx,p,empresaId,mes);
    validar(e.versao===campo("versao"),desatualizado);
    validar(!e.restricao,"Peça ao administrador que revise a mudança de origem.");
    if(cmd==="reabrir"){
      validar(podeFecharContabilidade(p)&&e.fechado&&e.ultimo===mes,"Reabra primeiro o fechamento mais recente.");
      const motivo=texto(campo("motivo"),6,250);
      await tx.periodoContabil.update({where:{empresaId_mes:{empresaId,mes}},data:{fechado:false}});
      return registrar("Competência reaberta. "+motivo,{anterior:e.fechado.assinatura});
    }
    validar(!e.fechado&&(!e.ultimo||mes>e.ultimo),"Competência fechada. Reabra antes de alterar.");
    if(cmd==="conta"||cmd==="alternar"){
      validar(admin,semAcesso);
      const codigo=campo("codigo");
      if(cmd==="conta"){
        const nome=texto(campo("nome"),2,80);
        const grupoConta=campo("grupo") as Conta["grupo"];
        validar(/^\d{1,6}(\.\d{1,6}){0,5}$/.test(codigo)&&codigo.length<=24&&GRUPOS.includes(grupoConta),"Revise o código e o grupo da conta.");
        validar(!e.contas.some(c=>c.codigo===codigo),"O código já está em uso.");
        await tx.contaContabil.create({data:{empresaId,codigo,nome,grupo:grupoConta}});
        return registrar("Conta "+codigo+" cadastrada.",{nome,grupoConta});
      }
      const conta=e.contas.find(c=>c.codigo===codigo);
      validar(conta,"Conta inválida.");
      await tx.contaContabil.update({where:{empresaId_codigo:{empresaId,codigo}},data:{ativa:!conta.ativa}});
      return registrar("Conta "+codigo+(conta.ativa?" inativada.":" reativada."));
    }
    if(cmd==="fechar"){
      validar(podeFecharContabilidade(p),semAcesso);
      validar(mes===e.seguinte&&mes<=mesHoje(),"Feche os meses em ordem, até o mês atual.");
      validar(!e.faltaDistribuir&&!e.pendentes&&!e.divergente,"Resolva a distribuição, as classificações ou as alterações anteriores.");
      validar(campo("confirmar")==="sim","Confirme a revisão do livro.");
      const partidas=e.confirmadas.filter(x=>x.data.startsWith(mes));
      const tab=livros(e.confirmadas,e.contas,mes);
      validar(tab.balanco.resumo.at(-1)?.valor===0,"Balanço com diferença. Confira os saldos.");
      const foto={assinatura:e.assinatura,partidas,contas:e.contas,resumo:tab.balancete.resumo};
      const dados={fechado:true,assinatura:e.assinatura,fotografia:JSON.stringify(foto)};
      await tx.periodoContabil.upsert({where:{empresaId_mes:{empresaId,mes}},create:{empresaId,mes,...dados},update:dados});
      return registrar("Competência fechada com "+partidas.length+(partidas.length===1?" partida.":" partidas."),foto);
    }
    if(cmd==="manual"||cmd==="estorno"){
      const data=campo("data");
      validar(dataValida(data)&&data.slice(0,7)===mes,"Escolha uma data desta competência.");
      const historico=texto(campo("historico"),5,220);
      if(cmd==="estorno"){
        const alvo=e.porId.get(campo("chave"));
        validar(alvo&&!alvo.assinatura&&!alvo.estornoDe&&alvo.data<=data&&!e.estornadas.has(alvo.chave),"Selecione um ajuste contábil ainda não estornado e uma data válida.");
        const v=await tx.partidaContabil.create({data:{empresaId,mes,data,chave:randomUUID(),origem:"Estorno",estornoDe:alvo.chave,
          centro:alvo.centro,historico:"Estorno de "+alvo.data+" · "+historico,referencia:alvo.referencia,
          debito:alvo.credito,credito:alvo.debito,valor:alvo.valor}});
        return registrar("Ajuste estornado no livro.",v);
      }
      const debito=campo("debito"),credito=campo("credito");
      validarContas(debito,credito,e.contas);
      const abertura=campo("abertura")==="sim";
      if(abertura)validar(mes===e.empresa.inicio&&data.endsWith("-01")&&e.contas.filter(c=>[debito,credito].includes(c.codigo)).every(c=>["ATIVO","PASSIVO","PL"].includes(c.grupo)),
        "A abertura exige contas patrimoniais e o primeiro dia do primeiro mês.");
      const referencia=texto(campo("referencia"),1,64), centro=texto(campo("centro"),0,80), valor=valorEmCentavos(campo("valor"));
      const id=hash(["manual",empresaId,data,debito,credito,valor,referencia.toUpperCase(),centro.toUpperCase(),historico.toUpperCase()]);
      validar(!e.porId.has(id),"Este ajuste já foi registrado. Diferencie o documento se for outro fato.");
      const v=await tx.partidaContabil.create({data:{empresaId,mes,chave:id,data,debito,credito,valor,historico,referencia,centro,origem:abertura?"Abertura":"Ajuste"}});
      return registrar("Partida manual registrada no livro.",v);
    }
    const ids=[...new Set(form.getAll("item").map(String))];
    validar(ids.length&&ids.length<=500&&ids.every(i=>/^[a-f0-9]{64}$/.test(i)),"Selecione entre 1 e 500 itens.");
    if(cmd==="atribuir"||cmd==="devolver"){
      validar(admin,semAcesso);
      const mapa=cmd==="atribuir"?e.disponiveis:e.desta;
      const grupos=[...new Set(ids.map(k=>{
        const f=mapa.get(k);
        validar(f&&f.data.startsWith(mes),desatualizado);
        return grupo(f);
      }))];
      const origens=new Set(grupos);
      validar(!await tx.partidaContabil.count({where:{grupo:{in:grupos}}}),"Retire as classificações do grupo antes de mudar de empresa.");
      if(cmd==="atribuir"){
        // Os itens de um mesmo título, inclusive baixas em outras competências, mantêm um único CNPJ.
        if(e.ultimo){
          const {lerFatos}=await import("./fontes");
          const anteriores=await lerFatos(tx,e.ultimo);
          validar(!anteriores.some(f=>f.data.slice(0,7)>=e.empresa.inicio&&origens.has(grupo(f))),"O grupo pertence também a um mês fechado. Reabra-o primeiro.");
        }
        await tx.origemContabil.createMany({data:grupos.map(grupo=>({grupo,empresaId}))});
        await tx.excecaoDistribuicaoContabil.deleteMany({where:{grupo:{in:grupos}}});
      }else {
        validar(![...e.desta.values()].some(f=>e.fechadosSet.has(f.data.slice(0,7))&&origens.has(grupo(f))),"Este grupo pertence a um mês fechado.");
        const r=await tx.origemContabil.deleteMany({where:{grupo:{in:grupos},empresaId}});
        validar(r.count===grupos.filter(g=>!e.automaticos.has(g)).length,desatualizado);
        await tx.excecaoDistribuicaoContabil.createMany({data:grupos.map(grupo=>({grupo,usuarioId}))});
      }
      return registrar(cmd==="atribuir"?"Vínculos com a empresa salvos.":"Grupo devolvido à distribuição.",{grupos,ids});
    }
    const antigos=ids.map(k=>e.porId.get(k)).filter(x=>!!x);
    validar(antigos.every(x=>x.assinatura&&x.mes===mes),"Resolva a classificação na competência original antes de mudar de mês.");
    if(cmd==="limpar"){
      validar(antigos.length===ids.length,desatualizado);
      const r=await tx.partidaContabil.deleteMany({where:{empresaId,mes,chave:{in:ids},assinatura:{not:null}}});
      validar(r.count===ids.length,desatualizado);
      return registrar("Classificações retiradas do livro em aberto.",antigos);
    }
    validar(cmd==="classificar"||cmd==="sugestoes","Ação indisponível.");
    const mapa=new Map(e.fila.map(i=>[i.id,i]));
    const novas=ids.map(k=>{
      const f=e.desta.get(k), item=mapa.get(k);
      validar(f&&item&&f.data.startsWith(mes),desatualizado);
      const par=cmd==="sugestoes"&&!item.confirmado?item.sugestao:cmd==="classificar"?[campo("debito"),campo("credito")]:null;
      validar(par,"Selecione apenas pendências com sugestão disponível.");
      const [debito,credito]=par;
      validarContas(debito,credito,e.contas);
      validar(Number.isSafeInteger(f.valor)&&f.valor>0&&f.valor<=2147483647,"Valor de origem fora do limite de lançamento.");
      return {chave:k,empresaId,mes,data:f.data,origem:f.origem,referencia:f.referencia,historico:f.historico||f.categoria||f.tipo,centro:f.centro,
        grupo:grupo(f),assinatura:assinatura(f),debito,credito,valor:f.valor};
    });
    const fixar=[...new Set(novas.map(n=>n.grupo))].flatMap(g=>{
      const v=e.automaticos.get(g);
      if(!v)return [];
      validar(v.empresaId===empresaId,desatualizado);
      return [v];
    });
    await gravarVinculos(tx,fixar);
    if(antigos.length)await tx.partidaContabil.deleteMany({where:{empresaId,mes,chave:{in:ids},assinatura:{not:null}}});
    await tx.partidaContabil.createMany({data:novas});
    return registrar(novas.length+(novas.length===1?" partida classificada.":" partidas classificadas."),{antigos,novas});
  },{timeout:45000,maxWait:6000});
}
