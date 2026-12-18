import { acessoOperacionalGlobal, pode, podeVerContabilidade, type PoliticaAcesso } from "../acesso/politica";
import { diasDoMes, janelaFluxo, mesValido, type JanelaFluxo } from "./fluxo";
import { hojeISO, mesesEntre } from "../dominio/periodo";
import { catalogoGerenciais } from "./gerenciais-catalogo";
import { catalogoCarteira } from "./carteira-catalogo";
import type { ModeloRelatorio } from "./tipos";

const titulos: ModeloRelatorio["permissoes"] = ["financeiro.ver", "cadastros.sensiveis", "relatorios.exportar"];
export const livrosCentrais = [
  ["diario", "Livro diário", "Partidas confirmadas em ordem cronológica."],
  ["razao", "Livro razão", "Débitos, créditos e saldos por conta contábil."],
  ["balancete", "Balancete de verificação", "Saldos de abertura, movimentação e encerramento por conta."],
  ["dre", "Demonstração do resultado", "Receitas, despesas e resultado contábil da competência."],
  ["balanco", "Balanço patrimonial", "Posição de ativos, passivos e patrimônio líquido no fim da competência."],
] as const;

export const catalogo: ModeloRelatorio[] = [
  { id:"fluxo", titulo:"Fluxo de caixa", descricao:"Saldo inicial e final, entradas e saídas por data de lançamento e conta.", grupo:"Caixa", modo:"periodo", permissoes:["caixa.ver","cadastros.sensiveis"] },
  { id:"receber", titulo:"Contas a receber", descricao:"Clientes, vencimentos, valores recebidos e saldo por título.", grupo:"Financeiro", modo:"mensal", permissoes:titulos },
  { id:"pagar", titulo:"Contas a pagar", descricao:"Fornecedores, vencimentos, valores pagos e saldo por despesa.", grupo:"Financeiro", modo:"mensal", permissoes:titulos },
  ...catalogoGerenciais,
  ...catalogoCarteira,
  { id:"ofx", titulo:"Conciliação bancária OFX", descricao:"Confira transações do extrato e quais estão vinculadas ao caixa.", grupo:"Bancos", modo:"periodo", permissoes:["pagamentos.conciliar","caixa.ver","contas.ver","cadastros.sensiveis"] },
  { id:"ofx-pendentes", titulo:"Pendências do extrato", descricao:"Localize transações sem vínculo ou que exigem nova conferência.", grupo:"Bancos", modo:"periodo", permissoes:["pagamentos.conciliar","caixa.ver","contas.ver","cadastros.sensiveis"] },
  { id:"boletos", titulo:"Boletos Sicoob", descricao:"Veja a situação bancária e a conciliação por vencimento em produção.", grupo:"Bancos", modo:"periodo", permissoes:["boletos.ver","financeiro.ver","cadastros.sensiveis"] },
  { id:"mensagens", titulo:"Cobranças por e-mail e WhatsApp", descricao:"Acompanhe os envios por canal, etapa e situação pela data de criação.", grupo:"Cobranças", modo:"periodo", permissoes:["comunicacoes.ver"] },
  { id:"nfse", titulo:"Notas fiscais de serviço", descricao:"NFS-e por competência, ambiente e situação. Total de notas autorizadas em produção.", grupo:"Fiscal", modo:"periodo", permissoes:["fiscal.ver"] },
  ...livrosCentrais.map(([id,titulo,descricao]):ModeloRelatorio => ({
    id,titulo,descricao,grupo:"Contabilidade",modo:"mensal",permissoes:["financeiro.ver","contabilidade.ver"],
  })),
];

// Os modelos de comissões nunca são enviados no catálogo geral.
const privativos: ModeloRelatorio[] = [
  {id:"comissoes",titulo:"Comissões por empreendimento",descricao:"",grupo:"Comissões",modo:"mensal",permissoes:["comissoes.ver"]},
  {id:"historico-comissoes",titulo:"Comissões do Widesys por título",descricao:"Composição dos recebimentos, base e comissão por competência.",grupo:"Comissões",modo:"mensal",permissoes:["comissoes.ver"]},
  {id:"taxas-comissao",titulo:"Taxas por empreendimento",descricao:"",grupo:"Comissões",modo:"mensal",permissoes:["comissoes.ver"]},
];

export function autorizado(p: PoliticaAcesso, m: ModeloRelatorio) {
  if (!pode(p, "relatorios.ver") || !m.permissoes.every(acao => pode(p,acao))) return false;
  if (m.grupo === "Contabilidade") return podeVerContabilidade(p);
  if (!acessoOperacionalGlobal(p)) return false;
  if (m.grupo === "Comissões" || m.id === "mensagens" || m.id === "nfse") return p.perfil === "ADMINISTRADOR";
  return !m.permissoes.includes("cadastros.sensiveis") || ["ADMINISTRADOR","FINANCEIRO"].includes(p.perfil);
}

export function localizarModelo(p: PoliticaAcesso, id: string) {
  const modelo = [...catalogo,...privativos].find(m => m.id === id);
  return modelo && autorizado(p, modelo) ? modelo : null;
}

export function intervaloModelo(m: ModeloRelatorio, q: URLSearchParams): JanelaFluxo | null {
  if (m.modo === "atual") {
    const hoje = hojeISO();
    return {de:hoje, ate:hoje, conta:"todas"};
  }
  const j = janelaFluxo(q);
  if (!j || !mesValido(j.de.slice(0,7)) || !mesValido(j.ate.slice(0,7)) || j.conta.length > 100) return null;
  const inicio = j.de.slice(0,7), fim = j.ate.slice(0,7);
  if (mesesEntre(inicio,fim).length > 60 || (m.grupo === "Contabilidade" && inicio !== fim)) return null;
  if (m.grupo !== "Caixa" && j.conta !== "todas") return null;
  return m.modo === "mensal" ? { ...j, de:diasDoMes(inicio).de, ate:diasDoMes(fim).ate } : j;
}
