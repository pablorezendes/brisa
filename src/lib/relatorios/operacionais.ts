import "server-only";
import { prisma } from "../db";
import type { PoliticaAcesso } from "../acesso/politica";
import { filtroRecebimentosUnificados } from "../consultas/filtro-unificacao-nativa";
import { filtroGovernanca } from "../governanca/filtros";
import { relatarOfx } from "../ofx/servico";
import { rotuloJanela, type JanelaFluxo } from "./fluxo";
import type { ModeloRelatorio, Relatorio } from "./tipos";

export const emissao = () => new Intl.DateTimeFormat("pt-BR", {
  timeZone:"America/Sao_Paulo", dateStyle:"short", timeStyle:"short",
}).format(new Date());
export const coluna = (titulo:string, tipo:Relatorio["colunas"][number]["tipo"], largura = 90) => ({titulo,tipo,largura});
export const quantidade = (rotulo:string, valor:number) => ({rotulo, valor, tipo:"numero" as const});
const legenda = (v:string) => v.replaceAll("_"," ");

export async function operacional(m:ModeloRelatorio,j:JanelaFluxo,p:PoliticaAcesso):Promise<Relatorio> {
  const topo = {secao:m.grupo,titulo:m.titulo,periodo:rotuloJanela(j),emitidoEm:emissao()};
  const periodo = {gte:j.de,lte:j.ate};
  if (m.id === "ofx" || m.id === "ofx-pendentes") {
    const registros = (await relatarOfx(prisma,p,j.de,j.ate)).filter(l => m.id === "ofx" || l.estado !== "conciliado");
    const estados = {conciliado:"Conciliado", revisar:"Revisar vínculo", semPar:"Sem par", sugestao:"Pendente", escolher:"Pendente"};
    return {...topo, filtros:"Data do extrato · Uma linha por transação visível, mesmo em arquivos sobrepostos. Valores do banco.",
      resumo:[quantidade("Transações",registros.length),quantidade("Pendentes",registros.filter(l=>l.estado!=="conciliado").length),
        {rotulo:"Entradas",valor:registros.reduce((s,l)=>s+Math.max(l.valor,0),0)},
        {rotulo:"Saídas",valor:registros.reduce((s,l)=>s+Math.min(l.valor,0),0)}],
      colunas:[coluna("Data","data",70),coluna("Conta","texto",120),coluna("Extrato","texto",160),coluna("Situação","texto"),
        coluna("Vínculo no caixa","texto",150),coluna("Valor","dinheiro")],
      linhas:registros.map(l=>({contabiliza:true,celulas:[l.data,l.conta,l.descricao,estados[l.estado],l.vinculado,l.valor]}))};
  }
  if (m.id === "boletos") {
    const boletos = await prisma.boleto.findMany({where:{...await filtroGovernanca(prisma,"BOLETO"),
      recebimento:await filtroRecebimentosUnificados(),ambienteBanco:"PRODUCAO",dataVencimento:periodo},
      select:{seuNumero:true,status:true,conciliacaoStatus:true,dataVencimento:true,valor:true,valorPago:true},
      orderBy:[{dataVencimento:"asc"},{seuNumero:"asc"}]});
    const confirmado = (b:typeof boletos[number])=>b.status==="LIQUIDADO" && b.conciliacaoStatus==="CONCILIADO";
    const pagos = boletos.filter(confirmado);
    return {...topo,filtros:"Vencimento · Produção · Só liquidações conciliadas entram no total. Avisos bancários não são baixas.",
      resumo:[quantidade("Boletos",boletos.length),quantidade("Liquidados e conciliados",pagos.length),
        {rotulo:"Valor conciliado",valor:pagos.reduce((s,b)=>s+(b.valorPago??0),0)}],
      colunas:[coluna("Vencimento","data"),coluna("Seu número","texto"),coluna("Situação","texto",160),
        coluna("Conciliação","texto",110),{...coluna("Nominal","dinheiro"),subtotal:false},coluna("Conciliado","dinheiro")],
      linhas:boletos.map(b=>({contabiliza:confirmado(b),celulas:[b.dataVencimento,b.seuNumero,legenda(b.status),b.conciliacaoStatus,b.valor,confirmado(b)?b.valorPago:null]}))};
  }
  if (m.id === "nfse") {
    const notas = await prisma.notaFiscalServico.findMany({where:{...await filtroGovernanca(prisma,"NFSE"),competencia:periodo},
      select:{numero:true,competencia:true,ambiente:true,status:true,valorServico:true},orderBy:[{competencia:"asc"},{id:"asc"}]});
    const oficial = (n:typeof notas[number])=>n.ambiente==="PRODUCAO" && n.status==="AUTORIZADA";
    const validas = notas.filter(oficial);
    return {...topo,filtros:"Data de competência · Somente notas autorizadas em produção entram no total.",
      resumo:[quantidade("Documentos",notas.length),quantidade("Autorizadas em produção",validas.length),
        {rotulo:"Serviços autorizados",valor:validas.reduce((s,n)=>s+n.valorServico,0)}],
      colunas:[coluna("Competência","data"),coluna("Número","texto"),coluna("Ambiente","texto"),coluna("Situação","texto"),
        coluna("Serviço","dinheiro"),coluna("Entra no total","texto")],
      linhas:notas.map(n=>({contabiliza:oficial(n),celulas:[n.competencia,n.numero,n.ambiente,n.status,n.valorServico,oficial(n)?"Sim":"Não"]}))};
  }
  if (m.id === "mensagens") {
    const envios = await prisma.mensagemCobranca.groupBy({
      by:["canal","etapa","status"],where:{criadoEm:{gte:new Date(j.de+"T00:00:00-03:00"),lte:new Date(j.ate+"T23:59:59.999-03:00")}},
      _count:{_all:true},_sum:{tentativas:true},orderBy:[{canal:"asc"},{etapa:"asc"},{status:"asc"}],
    });
    return {...topo,filtros:"Data de criação · Cada mensagem aparece uma vez pela situação atual, mesmo após várias tentativas.",
      resumo:[quantidade("Mensagens",envios.reduce((s,e)=>s+e._count._all,0)),quantidade("Tentativas",envios.reduce((s,e)=>s+(e._sum.tentativas??0),0))],
      colunas:[coluna("Canal","texto"),coluna("Etapa","texto"),coluna("Situação","texto"),coluna("Mensagens","numero"),coluna("Tentativas","numero")],
      linhas:envios.map(e=>({contabiliza:true,celulas:[e.canal,legenda(e.etapa),legenda(e.status),e._count._all,e._sum.tentativas]}))};
  }
  throw new Error("Relatório indisponível.");
}
