import { afterAll,beforeAll,afterEach,beforeEach,it,expect,vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { copyFileSync, mkdtempSync, unlinkSync, rmdirSync } from "node:fs";
import { criarSchemaSinteticoDespesas } from "../despesas/testes-banco";
import { executarContabilidade } from "./servico";
import { consultar, politicaAtual, situacaoLivro } from "./consulta";
import { livros } from "./livros";
import { cnpjValido, valorEmCentavos } from "./dominio";
vi.mock("server-only",()=>({}));

const dir=mkdtempSync(join(tmpdir(),"brisa-livros-"));
const modelo=join(dir,"modelo.db"), teste=join(dir,"teste.db");
const conectar=(arquivo:string)=>new PrismaClient({datasourceUrl:"file:"+arquivo.replaceAll("\\","/")});
let db:PrismaClient;
const dados=(valores:Record<string,string>,itens:string[]=[])=>{
  const form=new FormData();
  for(const [k,v] of Object.entries(valores))form.set(k,v);
  for(const i of itens)form.append("item",i);
  return form;
};
const ler=(usuario="contador",mes="2026-10",empresa="a")=>db.$transaction(async tx=>consultar(tx,await politicaAtual(tx,usuario),empresa,mes));
const fazer=async (cmd:string,extra:Record<string,string>={},itens:string[]=[],user="contador")=>{
  const mes=extra.mes??"2026-10", empresa=extra.empresa??"a";
  const versao=extra.versao??(await ler(user,mes,empresa)).versao;
  return executarContabilidade(db,user,dados({comando:cmd,empresa,mes,versao,...extra},itens));
};
const ajuste={data:"2026-10-01",historico:"Saldo inicial de banco",referencia:"ABR",valor:"1.200,50",debito:"1.01",credito:"3.01",abertura:"sim"};
beforeAll(async()=>{
  const conn=conectar(modelo);
  try {
    await criarSchemaSinteticoDespesas(conn);
    for(const id of ["admin","contador","leitura","outro"]){
      await conn.usuario.create({data:{id,nome:id,usuario:id,senhaHash:"x",perfil:id==="admin"?"ADMINISTRADOR":"CONTABILIDADE",acessoGlobal:true,
        permissoesExtras:id==="contador"?'["contabilidade.editar","contabilidade.fechar","caixa.editar"]':"[]"}});
    }
    const {iniciais}=await import("./dominio");
    for(const id of ["a","b"]){
      await conn.empresaContabil.create({data:{id,nome:"Empresa "+id,cnpj:id==="a"?"11222333000181":"12345678000195",inicio:"2026-10",contas:{create:iniciais}}});
    }
    await conn.acessoContabil.createMany({data:["contador","leitura"].map(usuarioId=>({empresaId:"a",usuarioId}))});
  }finally{await conn.$disconnect();}
},60000);
beforeEach(()=>{copyFileSync(modelo,teste);db=conectar(teste);});
afterEach(async()=>{await db.$disconnect();unlinkSync(teste);});
afterAll(()=>{unlinkSync(modelo);rmdirSync(dir);});
async function financeiro(){
  const base={capturadoEm:new Date("2026-10-10"),snapshotHash:"sha",snapshot:"{}"};
  await db.tituloFinanceiroLegado.create({data:{...base,id:"t",legadoId:"21",ultimoItemId:"it",natureza:"PAGAR",escopo:"TITULO_PAGAR",
    competencia:"2026-10",vencimento:"2026-10-10",situacaoNormalizada:"PAGO",valorDevido:18000,valorPago:18000,valorAberto:0}});
  await db.movimentoFinanceiroLegado.create({data:{...base,id:"m",legadoId:"22",ultimoItemId:"im",dataMovimento:"2026-11-05",natureza:"SAIDA",valor:-18000}});
  await db.baixaFinanceiraLegado.create({data:{...base,legadoId:"23",ultimoItemId:"ib",tituloEscopo:"TITULO_PAGAR",tituloLegadoId:"21",movimentoLegadoId:"22",
    escopo:"BAIXA_PAGAR",natureza:"PAGAMENTO",dataPagamento:"2026-11-05",valor:18000,forma:"PIX"}});
}
it("valida empresa e centavos sem arredondamento silencioso",async()=>{
  expect(cnpjValido("12.ABC.345/01DE-35")).toBe("12ABC34501DE35");
  expect(()=>cnpjValido("11.222.333/0001-82")).toThrow();
  expect(valorEmCentavos("1.234,56")).toBe(123456);
  for(const v of ["1,234","1.00","-50","0,00"])expect(()=>valorEmCentavos(v)).toThrow();
  const cfg={cnpj:"12.ABC.345/01DE-35",nome:"Empresa QA"};
  await fazer("empresa",cfg,[],"admin");
  await expect(fazer("empresa",cfg,[],"admin")).rejects.toThrow("já possui");
  expect(await db.empresaContabil.count()).toBe(3);
});
it("protege por função, vínculo e empresa e não libera alterações financeiras",async()=>{
  await db.usuario.update({where:{id:"contador"},data:{acessoGlobal:false,permissoesNegadas:'["carteira.ver"]'}});
  expect((await ler("contador")).empresa.id).toBe("a");
  await expect(ler("outro")).rejects.toThrow("autorizada");
  await expect(ler("contador","2026-10","b")).rejects.toThrow("autorizada");
  await expect(fazer("manual",ajuste,[],"leitura")).rejects.toThrow();
  await expect(fazer("acesso",{usuario:"contador",empresa:"b",permitir:"sim"})).rejects.toThrow();
  await expect(fazer("conta",{nome:"Teste",grupo:"ATIVO",codigo:"1.22"})).rejects.toThrow();
  await fazer("acesso",{usuario:"outro",permitir:"sim"},[],"admin");
  expect((await ler("outro")).empresa.id).toBe("a");
  await fazer("acesso",{usuario:"outro",permitir:"nao"},[],"admin");
  await expect(ler("outro")).rejects.toThrow();
  expect((await db.$transaction(tx=>politicaAtual(tx,"contador"))).permissoes).not.toContain("caixa.editar");
});
it("avisa sobre um lançamento novo de mês encerrado sem alterar o livro ou expor a distribuição",async()=>{
  await fazer("fechar",{confirmar:"sim"});
  await financeiro();
  const out=await ler();
  expect(out.distribuicaoPendente).toBe("2026-10");
  expect(out.distribuir).toHaveLength(0);
  expect(out.confirmadas).toHaveLength(0);
  expect(situacaoLivro(out,"2026-10")).toContain("distribuição posterior pendente");
  const id=(await ler("admin")).distribuir[0].id;
  await expect(fazer("fechar",{mes:"2026-11",confirmar:"sim"})).rejects.toThrow("distribuição");
  await fazer("atribuir",{empresa:"b"},[id],"admin");
  expect((await ler()).distribuicaoPendente).toBeUndefined();
  expect((await ler("contador","2026-11")).fila).toHaveLength(0);
  await fazer("fechar",{mes:"2026-11",confirmar:"sim"});
});
it("não sugere uma conta pelo histórico quando há classificações diferentes da mesma categoria",async()=>{
  const dado={centroCusto:"GERAL",tipo:"ENTRADA",categoria:"Aporte",criadoManualBrisa:true,valor:1000};
  await db.lancamentoCaixa.createMany({data:["2026-10-02","2026-10-03","2026-11-05"].map((data,i)=>({...dado,id:"cx"+i,data,mesReferencia:data.slice(0,7)}))});
  const out=(await ler("admin")).distribuir;
  await fazer("atribuir",{},out.map(f=>f.id),"admin");
  await fazer("classificar",{debito:"1.01",credito:"3.01"},[out[0].id]);
  await fazer("classificar",{debito:"1.01",credito:"3.02"},[out[1].id]);
  const mes="2026-11";
  await fazer("atribuir",{mes},[(await ler("admin",mes)).distribuir[0].id],"admin");
  expect((await ler("contador",mes)).fila[0].sugestao).toBeUndefined();
});
it("classifica o título e sua quitação em meses distintos, sem duplicar, misturar empresas ou escrever no caixa",async()=>{
  await financeiro();
  const inicio=await ler("admin");
  const id=inicio.distribuir[0].id;
  expect((await ler()).distribuir).toHaveLength(0);
  await expect(fazer("atribuir",{},[id])).rejects.toThrow();
  await fazer("atribuir",{},[id,id],"admin");
  await expect(fazer("atribuir",{empresa:"b"},[id],"admin")).rejects.toThrow();
  expect((await ler("admin","2026-11","b")).fila).toHaveLength(0);
  await expect(fazer("fechar",{confirmar:"sim"})).rejects.toThrow();
  const classificar={credito:"2.01",debito:"5.02"};
  await expect(fazer("classificar",classificar,[id,"0".repeat(64)])).rejects.toThrow();
  expect(await db.partidaContabil.count()).toBe(0);
  await fazer("classificar",classificar,[id]);
  await fazer("classificar",classificar,[id]);
  await expect(fazer("devolver",{},[id],"admin")).rejects.toThrow();
  await fazer("fechar",{confirmar:"sim"});
  await expect(fazer("limpar",{},[id])).rejects.toThrow("fechada");
  const mes="2026-11";
  const nov=await ler("contador",mes);
  expect(nov.fila[0].sugestao).toEqual(["2.01","1.01"]);
  await fazer("sugestoes",{mes},[nov.fila[0].id]);
  await fazer("fechar",{mes,confirmar:"sim"});
  await expect(fazer("reabrir",{motivo:"Correção"})).rejects.toThrow();
  const fim=await ler("contador",mes);
  expect(fim.confirmadas).toHaveLength(2);
  const rel=livros(fim.confirmadas,fim.contas,mes);
  expect(rel.dre.resumo.at(-1)?.valor).toBe(0);
  expect(rel.balanco.resumo.at(-1)?.valor).toBe(0);
  expect((await db.movimentoFinanceiroLegado.findMany()).map(m=>m.valor)).toEqual([-18000]);
  expect(await db.lancamentoCaixa.count()).toBe(0);
  expect(await db.baixaFinanceiraLegado.count()).toBe(1);
  await db.tituloFinanceiroLegado.update({where:{id:"t"},data:{vencimento:"2026-10-12"}});
  expect((await ler("contador",mes)).divergente).toBe("2026-10");
  expect((await ler("admin")).confirmadas[0].data).toBe("2026-10-10");
  await fazer("reabrir",{motivo:"Revisar o vencimento",mes},[],"admin");
  await fazer("reabrir",{motivo:"Revisar o vencimento"},[],"admin");
  expect((await ler()).pendentes).toBe(1);
  expect((await ler()).confirmadas).toHaveLength(0);
});
it("rejeita repetição, conta inativa e edição concorrente, registra estorno único e mantém trilha",async()=>{
  const versao=(await ler()).versao;
  await expect(fazer("manual",{...ajuste,credito:"1.01"})).rejects.toThrow();
  await expect(fazer("manual",{...ajuste,historico:"Comissão do gestor"})).rejects.toThrow();
  await fazer("manual",ajuste);
  await expect(fazer("manual",{...ajuste,versao})).rejects.toThrow("mudaram");
  await expect(fazer("manual",ajuste)).rejects.toThrow("já foi");
  const alvo=(await ler()).manuais[0];
  const estornar={chave:alvo.chave,historico:"Banco incorreto",data:"2026-10-02"};
  await fazer("estorno",estornar);
  await expect(fazer("estorno",estornar)).rejects.toThrow();
  await fazer("alternar",{codigo:"1.01"},[],"admin");
  await expect(fazer("manual",{...ajuste,valor:"5,00"})).rejects.toThrow();
  const e=await ler();
  expect(e.manuais).toHaveLength(2);
  expect(e.eventos).toHaveLength(3);
  expect(livros(e.confirmadas,e.contas,"2026-10").balanco.resumo[0].valor).toBe(0);
});
