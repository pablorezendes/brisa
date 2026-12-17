export const GRUPOS = ["ATIVO","PASSIVO","PL","RECEITA","DESPESA"] as const;
export type Conta = { codigo: string; nome: string; grupo: typeof GRUPOS[number]; ativa: boolean };
export type Fato = {
  chave: string; data: string; tipo: "PAGAR"|"RECEBER"|"ENTRADA"|"SAIDA"; valor: number;
  historico: string; categoria: string; centro: string; referencia: string; origem: string;
  vinculo: "PAGAR"|"RECEBER"|null; conta: string; grupo?: string; cnpjSugerido?: string;
};
export type Partida = {
  chave: string; data: string; historico: string; referencia: string; origem: string;
  centro: string; debito: string; credito: string; valor: number;
};
export const NOMES = { PAGAR: "Conta a pagar", RECEBER: "Conta a receber", ENTRADA: "Entrada", SAIDA: "Saída" };
export const GRUPO_NOME = { ATIVO:"Ativo", PASSIVO:"Passivo", PL:"Patrimônio líquido", RECEITA:"Receita", DESPESA:"Despesa" };
export function formatarCnpj(s:string) {
  return s.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
}
export type ItemFila = {
  id:string; tipo:Fato["tipo"]; data:string; categoria:string; referencia:string; historico:string;
  valor:number; conta:string; centro:string; sugestao?:[string,string]; confirmado:boolean;
  alterado:boolean; sugerida:boolean; grupo:string; devolucaoBloqueada?:boolean;
};
export type PainelDistribuicao = {
  versao: string;
  grupos: {
    id:string; empreendimento:string; categoria:string; pelaCategoria?:boolean; quantidade:number;
    inicio:string; fim:string; exemplos:string[]; permitidas:string[];
  }[];
  regras: {id:string; empreendimento:string; categoria:string; pelaCategoria?:boolean; empresaId:string; quantidade:number}[];
  excecoes: {motivo:string; quantidade:number; mes:string; referencia:string}[];
};
