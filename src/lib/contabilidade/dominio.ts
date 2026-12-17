import { createHash } from "node:crypto";
import { contemComissaoRestrita } from "../despesas/sigilo";
import { mesValido } from "../relatorios/fluxo";
import type { Conta, Fato, Partida } from "./tipos";

export class ErroContabil extends Error {}
export function validar(cond: unknown, msg:string): asserts cond {
  if (!cond) throw new ErroContabil(msg);
}
export const hash = (v:unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const chave = (f:Fato) => hash(["F",f.chave]);
export const grupo = (f:Fato) => hash(["G", f.grupo || f.chave]);
export const assinatura = (f:Fato) => hash([f.chave, f.grupo, f.tipo, f.data, f.valor, f.origem, f.historico, f.referencia, f.categoria, f.centro, f.conta, f.vinculo, f.cnpjSugerido]);
export const mesHoje = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date()).slice(0,7);
export function proximo(mes:string) {
  return new Date(Date.UTC(Number(mes.slice(0,4)),Number(mes.slice(5)),1)).toISOString().slice(0,7);
}
export function periodo(mes:string) {
  validar(mesValido(mes),"Selecione uma competência válida.");
  return mes;
}
export function cnpjValido(s:string) {
  const c = s.toUpperCase().replace(/[.\s/-]/g,"");
  validar(/^[A-Z\d]{12}\d{2}$/.test(c) && !/^(.)\1+$/.test(c),"Informe um CNPJ válido.");
  for (const i of [12,13]) {
    const soma = Array.from(c.slice(0,i)).reduce((t,ch,j)=>t+(ch.charCodeAt(0)-48)*(2+(i-1-j)%8),0);
    validar(Number(c[i])=== (soma%11<2 ? 0 : 11-soma%11),"Confira os dígitos do CNPJ.");
  }
  return c;
}
export function texto(s:string,min:number,max:number) {
  const t=s.trim().replace(/\s+/g," ");
  validar(t.length>=min && t.length<=max && !/[\x00-\x1F]/.test(t),"Confira os campos de texto e os limites indicados.");
  validar(!contemComissaoRestrita(t),"Informações de comissão ficam na área restrita.");
  return t;
}
export function valorEmCentavos(s:string) {
  const t=s.trim();
  validar(/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(t),"Use o formato 1.234,56 para o valor.");
  const [reais,fracao=""]=t.replaceAll(".","").split(",");
  const v=Number(reais)*100+Number(fracao.padEnd(2,"0"));
  validar(Number.isSafeInteger(v)&&v>0&&v<=2147483647,"Informe um valor de R$ 0,01 a R$ 21.474.836,47.");
  return v;
}
export const iniciais: Conta[] = [
  ["1.01","Bancos e caixa","ATIVO"],["1.02","Contas a receber","ATIVO"],["1.03","Adiantamentos","ATIVO"],
  ["1.04","Imobilizado","ATIVO"],["1.05","Transferências em trânsito","ATIVO"],
  ["2.01","Fornecedores a pagar","PASSIVO"],["2.02","Repasses a proprietários","PASSIVO"],
  ["2.03","Tributos a recolher","PASSIVO"],["2.04","Depósitos e garantias","PASSIVO"],
  ["3.01","Capital social","PL"],["3.02","Resultados acumulados","PL"],
  ["4.01","Receita de serviços","RECEITA"],["4.02","Aluguéis próprios","RECEITA"],["4.03","Receita financeira","RECEITA"],
  ["5.01","Despesas administrativas","DESPESA"],["5.02","Manutenção","DESPESA"],["5.03","Tarifas bancárias","DESPESA"],
  ["5.04","Tributos e taxas","DESPESA"],["5.05","Seguros","DESPESA"],["5.06","Transporte","DESPESA"],
].map(([codigo,nome,grupo])=>({codigo,nome,grupo:grupo as Conta["grupo"],ativa:true}));

export function validarContas(d:string,c:string,contas:Conta[]) {
  validar(d!==c && [d,c].every(k=>contas.some(x=>x.ativa&&x.codigo===k)),"Escolha duas contas ativas e diferentes.");
}
export function sugerir(f:Fato,contas:Conta[],anterior?:Partida):[string,string]|undefined {
  let par:[string,string]|undefined;
  if (anterior) par=[anterior.debito,anterior.credito];
  else if (f.vinculo==="PAGAR" && f.tipo==="SAIDA") par=["2.01","1.01"];
  else if (f.vinculo==="RECEBER" && f.tipo==="ENTRADA") par=["1.01","1.02"];
  if (par && par.every(c=>contas.some(a=>a.ativa&&a.codigo===c))) return par;
}
export function paraLivro(p:Partida):Partida {
  const {chave,data,historico,referencia,origem,centro,debito,credito,valor}=p;
  return {chave,data,historico,referencia,origem,centro,debito,credito,valor};
}
