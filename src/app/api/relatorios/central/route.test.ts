import { beforeEach, describe, it, expect, vi } from "vitest";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { montarPolitica } from "@/lib/acesso/politica";
import type { ItemHistorico } from "@/lib/comissoes/historico-tipos";
import { catalogo, intervaloModelo, localizarModelo } from "@/lib/relatorios/catalogo";

const mocks=vi.hoisted(()=>({
  acesso:vi.fn(), contas:vi.fn(), taxas:vi.fn(), comissoes:vi.fn(), boleto:vi.fn(), nota:vi.fn(), mensagens:vi.fn(),
}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({prisma:{
  $transaction:(f:(tx:object)=>unknown)=>f({}), boleto:{findMany:mocks.boleto},
  notaFiscalServico:{findMany:mocks.nota},mensagemCobranca:{groupBy:mocks.mensagens},
}}));
vi.mock("@/lib/acesso/servidor",()=>({acessoAtual:mocks.acesso}));
vi.mock("@/lib/relatorios/contas",()=>({consultarContas:mocks.contas}));
vi.mock("@/lib/comissoes/consulta",()=>({consultarTaxas:mocks.taxas,consultarComissoes:mocks.comissoes}));
vi.mock("@/lib/governanca/filtros",()=>({filtroGovernanca:async()=>({})}));
vi.mock("@/lib/consultas/filtro-unificacao-nativa",()=>({filtroRecebimentosUnificados:async()=>({})}));
import { GET } from "./route";

const politica=(perfil="ADMINISTRADOR",global=true,exportar=true)=>montarPolitica({
  id:"sintetico",perfil,ativo:true,acessoGlobal:global,regrasAcesso:[],
  permissoesExtras:JSON.stringify(["cadastros.sensiveis","pagamentos.conciliar","fiscal.ver","comunicacoes.ver",...(exportar?["relatorios.exportar"]:[])]),
  permissoesNegadas:"[]",
});
const req=(tipo:string,formato="previa",periodo="de=2026-10-15&ate=2026-11-05")=>
  GET(new Request("https://brisa.test/api/relatorios/central?tipo="+tipo+"&formato="+formato+"&"+periodo));
const itens:ItemHistorico[] = (["AUTOMATICO","REVISADO","PENDENTE","FORA"] as const).map((estado,i)=>({
  id:"interno-"+i,versao:"hash-privado",legadoId:"00"+i,mes:"2026-10",plano:"Aluguel Conjunto",imovel:"Sala 1",
  recebido:12000,aluguel:10000,iptu:700,cond:1300,outros:100,acrescimos:50,abatimento:150,
  base:10000,taxaBps:i===1?0:825,comissao:i===1?0:825,empreendimentoId:"interno-a",empreendimento:"Conjunto",
  estado,motivo:"Exemplo de composição",manual:i===1,fechado:false,
}));
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.acesso.mockResolvedValue(politica());
  mocks.contas.mockResolvedValue([]);
  mocks.taxas.mockResolvedValue([{empreendimento:"Conjunto",mes:"2026-10",taxaBps:825,origem:"Personalizada",vigencia:"2026-10"}]);
  mocks.comissoes.mockResolvedValue({linhas:[{empreendimento:"Conjunto",mes:"2026-10",quantidade:2,recebido:24000,base:20000,comissao:825}],semBase:1,
    historico:{itens,empreendimentos:[]}});
  mocks.boleto.mockResolvedValue([{seuNumero:"001",status:"PAGAMENTO_REPORTADO",valor:1000,valorPago:1000,conciliacaoStatus:"PENDENTE",dataVencimento:"2026-10-20"},
    {seuNumero:"002",status:"LIQUIDADO",valor:1001,valorPago:1001,conciliacaoStatus:"CONCILIADO",dataVencimento:"2026-10-24"}]);
  mocks.nota.mockResolvedValue(["PRODUCAO","HOMOLOGACAO"].map(ambiente=>({numero:"01",valorServico:1025,ambiente,status:"AUTORIZADA",competencia:"2026-10-30"})));
  mocks.mensagens.mockResolvedValue([{canal:"EMAIL",etapa:"DIA",status:"ENVIADA",_count:{_all:2},_sum:{tentativas:5}}]);
});

describe("Central de relatórios",()=>{
  it("identifica os modelos sem colisões, exclui os privativos do catálogo e não libera carteiras parciais",()=>{
    expect(catalogo.length).toBeGreaterThanOrEqual(48);
    expect(new Set(catalogo.map(m=>m.id)).size).toBe(catalogo.length);
    for (const m of catalogo){
      expect(m.id).toMatch(/^[a-z-]+$/);
      expect(m.grupo).not.toBe("Comissões");
      expect(localizarModelo(politica(),m.id)).toEqual(m);
      expect(localizarModelo(politica("FINANCEIRO",false),m.id)).toBeNull();
    }
  });
  it("separa datas exatas, competências completas, posição e competência de um livro",async()=>{
    const periodo="de=2026-10-15&ate=2026-11-05";
    const j=(tipo:string,p=periodo)=>intervaloModelo(localizarModelo(politica(),tipo)!,new URLSearchParams(p));
    expect(j("fluxo")).toMatchObject({de:"2026-10-15",ate:"2026-11-05"});
    expect(j("pagar")).toMatchObject({de:"2026-10-01",ate:"2026-11-30"});
    expect(j("diario")).toBeNull();
    expect(j("inadimplencia")?.de).toEqual(j("inadimplencia")?.ate);
    expect(j("fluxo","de=2020-01-01&ate=2025-01-01")).toBeNull();
    expect(j("pagar",periodo+"&conta=outra")).toBeNull();
    expect((await req("receber","pdf","de=2025-02-29&ate=2025-03-01")).status).toBe(400);
    expect(mocks.contas).not.toHaveBeenCalled();
    expect((await req("receber")).status).toBe(200);
    expect(mocks.contas).toHaveBeenCalledWith("RECEBER",["2026-10","2026-11"],expect.any(URLSearchParams));
  });
  it("protege modelos de uso restrito, opções e downloads mesmo por URL direta",async()=>{
    mocks.acesso.mockResolvedValue(politica("FINANCEIRO"));
    for(const id of ["comissoes","historico-comissoes","taxas-comissao","nfse","mensagens","diario","inexistente"]){
      for(const f of ["previa","pdf","xlsx"]) expect((await req(id,f)).status).toBe(403);
    }
    expect((await req("empresas","opcoes","mes=2026-10")).status).toBe(403);
    expect(mocks.taxas).not.toHaveBeenCalled();
    expect(mocks.comissoes).not.toHaveBeenCalled();
    mocks.acesso.mockResolvedValue(politica("FINANCEIRO",true,false));
    expect((await req("boletos")).status).toBe(200);
    expect((await req("boletos","xlsx")).status).toBe(403);
    expect((await req("pagar","pdf")).status).toBe(403);
    expect(mocks.contas).not.toHaveBeenCalled();
  });
  it("separa avisos bancários, testes fiscais e tentativas de envio",async()=>{
    const boletos=await (await req("boletos")).json();
    expect(boletos.resumo[2].valor).toBe(1001);
    expect(boletos.linhas[0].contabiliza).toBe(false);
    expect(mocks.boleto).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({ambienteBanco:"PRODUCAO"})}));
    const notas=await (await req("nfse")).json();
    expect(notas.resumo[2].valor).toBe(1025);
    expect((await (await req("mensagens")).json()).resumo[0].valor).toBe(2);
  });
  it("mostra a composição por título e soma apenas os automáticos e revisados, inclusive com taxa zero",async()=>{
    const previa=await (await req("historico-comissoes")).json();
    expect(mocks.comissoes).toHaveBeenCalledWith(expect.anything(),"2026-10-01","2026-11-30");
    expect(previa.resumo.map((r:{valor:number})=>r.valor)).toEqual([2,1,1,24000,20000,825]);
    expect(previa.linhas).toHaveLength(4);
    expect(previa.linhas[0].celulas).toEqual(["000","2026-10","Conjunto","Automático",12000,10000,700,1300,
      100,50,150,10000,8.25,825,expect.stringContaining("Sala 1")]);
    expect(previa.linhas[1].celulas[13]).toBe(0);
    expect(previa.linhas.map((l:{contabiliza:boolean})=>l.contabiliza)).toEqual([true,true,false,false]);
    expect(JSON.stringify(previa)).not.toMatch(/hash-privado|interno-/);
    mocks.comissoes.mockResolvedValueOnce({linhas:[],semBase:0});
    expect((await (await req("historico-comissoes")).json()).linhas).toEqual([]);
  });
  it.each(["comissoes","historico-comissoes","taxas-comissao","boletos","nfse","mensagens"])("gera e reabre os arquivos de %s",async id=>{
    const pdf=await req(id,"pdf");
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("cache-control")).toContain("no-store");
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBeGreaterThan(0);
    const xlsx=await req(id,"xlsx");
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers.get("content-disposition")).toContain("brisa-"+id);
    const book=new ExcelJS.Workbook();
    await book.xlsx.load(await xlsx.arrayBuffer());
    const aba=book.worksheets[0];
    expect(aba.autoFilter).toBeTruthy();
    if(id==="comissoes") expect(aba.getCell("F8").value).toBe(8.25);
    if(id==="historico-comissoes") {
      expect(aba.getCell("A8").value).toBe("000");
      expect(aba.getCell("M8").value).toBe(.0825);
      expect(aba.getCell("N8").value).toBe(8.25);
      expect(aba.getCell("N9").value).toBe(0);
      expect(aba.getCell("N10").value).toBeNull();
      expect(aba.getCell("P11").value).toBe("Não");
      expect(aba.getCell("E6").result).toBe(240);
      expect(aba.getCell("N6").result).toBe(8.25);
    }
    if(id==="taxas-comissao") expect(aba.getCell("C8").value).toBe(.0825);
  });
});
