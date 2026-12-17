import { acessoAtual } from "@/lib/acesso/servidor";
import { podeExportarContabilidade } from "@/lib/acesso/politica";
import { prisma } from "@/lib/db";
import { consultar, politicaAtual, situacaoLivro } from "@/lib/contabilidade/consulta";
import { livros, type Livro } from "@/lib/contabilidade/livros";
import { arquivoLivro } from "@/lib/contabilidade/exportar";
import { ErroContabil } from "@/lib/contabilidade/dominio";
import { formatarCnpj } from "@/lib/contabilidade/tipos";
import { mesValido } from "@/lib/relatorios/fluxo";

export const runtime="nodejs";
const headers = {"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const mime = {pdf:"application/pdf",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",csv:"text/csv; charset=utf-8"};
const erro=(status:number,mensagem:string)=>Response.json({erro:mensagem},{status,headers});

export async function GET(request:Request) {
  const p=await acessoAtual();
  if(!podeExportarContabilidade(p))return erro(403,"Sem acesso à exportação.");
  const q=new URL(request.url).searchParams;
  const mes=q.get("mes")??"", empresa=q.get("empresa")??"",conta=q.get("conta")||undefined;
  const formato=q.get("formato"),livro=q.get("livro") as Livro;
  if(!mesValido(mes)||!empresa||empresa.length>64||!["diario","razao","balancete","dre","balanco"].includes(livro)
    ||(formato!=="pdf"&&formato!=="csv"&&formato!=="xlsx"))return erro(400,"Confira a empresa, o livro e o período.");
  try{
    const e=await prisma.$transaction(async tx=>{
      const atual=await politicaAtual(tx,p.usuarioId);
      if(!podeExportarContabilidade(atual))throw new ErroContabil("Sem acesso.");
      return consultar(tx,atual,empresa,mes);
    },{timeout:45000});
    if(e.restricao)return erro(409,"A empresa precisa revisar alterações posteriores ao fechamento.");
    if(conta&&(livro!=="razao"||!e.contas.some(c=>c.codigo===conta)))return erro(400,"Selecione uma conta deste livro.");
    const tabela=livros(e.confirmadas,e.contas,mes,conta)[livro];
    const contexto=[e.empresa.nome,formatarCnpj(e.empresa.cnpj),situacaoLivro(e,mes),"Livro compartilhado sem dados restritos"].join(" · ");
    const bytes=await arquivoLivro(tabela,mes,contexto,formato);
    return new Response(bytes,{headers:{...headers,"Content-Type":mime[formato],
      "Content-Disposition":'attachment; filename="brisa-'+livro+'-'+e.empresa.cnpj+'-'+mes+'.'+formato+'"'}});
  }catch(err){
    if(err instanceof ErroContabil)return erro(403,"Sem acesso a este livro.");
    return erro(500,"Não foi possível gerar o arquivo.");
  }
}
