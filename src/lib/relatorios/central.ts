import "server-only";
import { prisma } from "../db";
import { type PoliticaAcesso, pode } from "../acesso/politica";
import { consultarComissoes, consultarTaxas } from "../comissoes/consulta";
import type { ItemHistorico } from "../comissoes/historico-tipos";
import { consultar, empresasVisiveis, politicaAtual, situacaoLivro } from "../contabilidade/consulta";
import { livros, type Livro } from "../contabilidade/livros";
import { formatarCnpj } from "../contabilidade/tipos";
import { mesesEntre } from "../dominio/periodo";
import { autorizado, localizarModelo } from "./catalogo";
import { relatorioCarteira } from "./carteira";
import { catalogoCarteira } from "./carteira-catalogo";
import { relatorioGerencial } from "./gerenciais";
import { catalogoGerenciais } from "./gerenciais-catalogo";
import { consultarFluxo } from "./consulta-fluxo";
import { consultarContas } from "./contas";
import { diasDoMes, type JanelaFluxo } from "./fluxo";
import { montarContas, montarFluxo, rotuloCompetencias } from "./montar";
import { coluna, emissao, operacional, quantidade } from "./operacionais";
import type { ModeloRelatorio, Relatorio } from "./tipos";

export class AvisoRelatorio extends Error {}

export async function opcoes(p:PoliticaAcesso, mes:string, tipo:string) {
  if (tipo === "empresas" && localizarModelo(p,"diario")) {
    return (await empresasVisiveis(prisma,p)).map(e=>({id:e.id,nome:e.nome+" · "+formatarCnpj(e.cnpj)}));
  }
  if (tipo === "contas" && localizarModelo(p,"fluxo")) {
    return (await consultarFluxo({...diasDoMes(mes),conta:"todas"}))?.contas ?? [];
  }
  return null;
}

function detalharHistorico(itens:ItemHistorico[]):Pick<Relatorio,"filtros"|"resumo"|"colunas"|"linhas"> {
  const situacoes = {AUTOMATICO:"Automático",REVISADO:"Revisado",PENDENTE:"Pendente",FORA:"Fora do cálculo"};
  const inclui = (item:ItemHistorico) => !!item.empreendimento && item.base !== null && item.comissao !== null
    && (item.estado === "AUTOMATICO" || item.estado === "REVISADO");
  const apurados = itens.filter(inclui);
  return {
    filtros:"Por competência · Uma linha por título. Apenas automáticos e revisados entram nos totais. Abatimentos são valores a descontar.",
    resumo:[quantidade("Títulos apurados",apurados.length),
      quantidade("Pendentes",itens.filter(i=>i.estado==="PENDENTE").length),
      quantidade("Fora do cálculo",itens.filter(i=>i.estado==="FORA").length),
      {rotulo:"Recebido nos apurados",valor:apurados.reduce((s,i)=>s+i.recebido,0)},
      {rotulo:"Base",valor:apurados.reduce((s,i)=>s+(i.base??0),0)},
      {rotulo:"Comissão",valor:apurados.reduce((s,i)=>s+(i.comissao??0),0)}],
    colunas:[coluna("Título","texto",36),coluna("Mês","data",44),coluna("Empreendimento","texto",80),
      coluna("Situação","texto",59),coluna("Recebido","dinheiro",54),coluna("Aluguel","dinheiro",52),
      coluna("IPTU","dinheiro",40),coluna("Condomínio","dinheiro",58),coluna("Outros","dinheiro",44),
      coluna("Acréscimos","dinheiro",56),coluna("Abatimento","dinheiro",56),coluna("Base","dinheiro",52),
      coluna("Taxa","percentual",40),coluna("Comissão","dinheiro",52),coluna("Detalhes","texto",110)],
    linhas:itens.map(i=>({
      contabiliza:inclui(i),
      celulas:[i.legadoId,i.mes,i.empreendimento,situacoes[i.estado],i.recebido,i.aluguel,i.iptu,i.cond,i.outros,
        i.acrescimos,i.abatimento,i.base,i.taxaBps===null?null:i.taxaBps/100,inclui(i)?i.comissao:null,
        [i.imovel,i.plano,i.motivo].filter(Boolean).join(" · ")],
    })),
  };
}

async function restrito(m:ModeloRelatorio,j:JanelaFluxo,periodo:string):Promise<Relatorio> {
  const topo = {secao:"Comissões · Uso restrito",titulo:m.titulo,periodo,emitidoEm:emissao()};
  if (m.id === "taxas-comissao") {
    const taxas = await prisma.$transaction(tx=>consultarTaxas(tx,j.de,j.ate));
    return {...topo, filtros:"Taxas vigentes no mês para novos lançamentos. Os registros anteriores mantêm a taxa original.",
      resumo:[quantidade("Empreendimentos",new Set(taxas.map(t=>t.empreendimento)).size),
        quantidade("Taxas personalizadas por mês",taxas.filter(t=>t.origem==="Personalizada").length)],
      colunas:[coluna("Empreendimento","texto",150),coluna("Competência","data"),coluna("Taxa","percentual"),coluna("Origem","texto"),coluna("Vigência desde","data")],
      linhas:taxas.map(l=>({contabiliza:true,celulas:[l.empreendimento,l.mes,l.taxaBps/100,l.origem,l.vigencia]}))};
  }
  const {linhas,semBase,historico} = await prisma.$transaction(tx=>consultarComissoes(tx,j.de,j.ate),{timeout:45000});
  if (m.id === "historico-comissoes") return {...topo,...detalharHistorico(historico?.itens??[])};
  return {...topo,filtros:"Por competência · Inclui os títulos automáticos e revisados do Widesys. Pendências e exclusões ficam fora dos totais. "+semBase+" recebimento(s) pendente(s) de apuração.",
    resumo:[quantidade("Títulos apurados",linhas.reduce((s,l)=>s+l.quantidade,0)),
      {rotulo:"Recebido",valor:linhas.reduce((s,l)=>s+l.recebido,0)},
      {rotulo:"Base",valor:linhas.reduce((s,l)=>s+l.base,0)},
      {rotulo:"Comissão",valor:linhas.reduce((s,l)=>s+l.comissao,0)}],
    colunas:[coluna("Empreendimento","texto",150),coluna("Competência","data"),coluna("Títulos","numero"),
      coluna("Recebido","dinheiro"),coluna("Base","dinheiro"),coluna("Comissão","dinheiro")],
    linhas:linhas.map(l=>({contabiliza:true,celulas:[l.empreendimento,l.mes,l.quantidade,l.recebido,l.base,l.comissao]}))};
}

export async function gerarRelatorio(p:PoliticaAcesso,m:ModeloRelatorio,j:JanelaFluxo,empresa:string,exportar:boolean):Promise<Relatorio> {
  if (!autorizado(p,m) || (exportar && !pode(p,"relatorios.exportar"))) throw new AvisoRelatorio("Acesso indisponível.");
  const meses = mesesEntre(j.de.slice(0,7),j.ate.slice(0,7));
  if (m.grupo === "Comissões") return restrito(m,j,rotuloCompetencias(meses));
  if (m.grupo === "Contabilidade") {
    if (!empresa || empresa.length>64 || meses.length!==1) throw new AvisoRelatorio("Selecione uma empresa e uma competência.");
    const mes = meses[0];
    const e = await prisma.$transaction(async tx=>{
      const atual = await politicaAtual(tx,p.usuarioId);
      if (!autorizado(atual,m) || (exportar && !pode(atual,"relatorios.exportar"))) throw new AvisoRelatorio("Livro indisponível.");
      return consultar(tx,atual,empresa,mes);
    },{timeout:45000});
    if (e.restricao) throw new AvisoRelatorio("Confira as alterações posteriores ao fechamento antes de emitir este livro.");
    const tabela = livros(e.confirmadas,e.contas,mes)[m.id as Livro];
    return {...tabela, secao:m.grupo,periodo:rotuloCompetencias(meses),emitidoEm:emissao(),
      filtros:[e.empresa.nome,formatarCnpj(e.empresa.cnpj),situacaoLivro(e,mes),"Livro compartilhado sem dados restritos",tabela.filtros].join(" · ")};
  }
  if (m.id==="fluxo") {
    const f = await consultarFluxo(j);
    if (!f) throw new AvisoRelatorio("Escolha uma conta disponível.");
    return montarFluxo(f);
  }
  if (m.id==="pagar" || m.id==="receber") {
    const dominio = m.id==="pagar" ? "PAGAR" : "RECEBER";
    const params = new URLSearchParams();
    return montarContas(dominio,await consultarContas(dominio,meses,params),meses,params);
  }
  if (catalogoGerenciais.some(x=>x.id===m.id)) return relatorioGerencial(m.id,j);
  if (catalogoCarteira.some(x=>x.id===m.id)) return relatorioCarteira(m.id,j);
  return operacional(m,j,p);
}
