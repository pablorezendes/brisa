import { podeNavegar, type NavegacaoAcesso, type PermissaoAcesso } from "@/lib/acesso/politica";
import type { IconeMenuNome } from "@/components/icones-menu";

const listasConsolidadas = ["/recebimentos", "/financeiro/contas-a-pagar", "/caixa", "/caixa/fluxo", "/cadastros/base-unificada"];

export function destinoDisponivel(acesso: NavegacaoAcesso, perfil: string, href: string) {
  if (!podeNavegar(acesso, href)) return false;
  if (!listasConsolidadas.includes(href)) return true;
  return ["ADMINISTRADOR", "FINANCEIRO"].includes(perfil) && acesso.permissoes.includes("cadastros.sensiveis");
}

type Atalho = {
  href: string;
  nome: string;
  descricao: string;
  icone: IconeMenuNome;
  exige: PermissaoAcesso[];
};

const atalhos: Atalho[] = [
  { href: "/recebimentos/novo", nome: "Conta a receber", descricao: "Cobrar um contrato", icone: "recebimentos", exige: ["recebimentos.editar", "pagamentos.conciliar"] },
  { href: "/financeiro/contas-a-pagar/novo", nome: "Conta a pagar", descricao: "Registrar uma despesa", icone: "financeiro", exige: ["despesas.ver", "despesas.editar"] },
  { href: "/caixa/novo", nome: "Movimento de caixa", descricao: "Entrada ou saída avulsa", icone: "caixa", exige: ["caixa.editar"] },
  { href: "/cadastros/pessoas?novo=1", nome: "Pessoa ou empresa", descricao: "Escolher o tipo de cadastro", icone: "pessoas", exige: ["cadastros.editar"] },
  { href: "/cadastros/locatarios?novo=1", nome: "Inquilino", descricao: "Quem aluga o imóvel", icone: "locatarios", exige: ["cadastros.editar", "cadastros.sensiveis"] },
  { href: "/cadastros/fornecedores?novo=1", nome: "Fornecedor", descricao: "Quem fornece ou presta serviços", icone: "pessoas", exige: ["cadastros.editar"] },
  { href: "/cadastros/empreendimentos?novo=1", nome: "Empreendimento", descricao: "Prédio ou grupo de imóveis", icone: "empreendimentos", exige: ["cadastros.editar"] },
  { href: "/cadastros/unidades?novo=1", nome: "Imóvel", descricao: "Casa, sala ou unidade", icone: "unidades", exige: ["cadastros.editar"] },
  { href: "/contratos/novo", nome: "Contrato", descricao: "Vincular imóvel e inquilino", icone: "contratos", exige: ["contratos.editar", "cadastros.sensiveis"] },
];

export function novosDisponiveis(acesso: NavegacaoAcesso, perfil: string) {
  return atalhos.filter(({ href, exige }) =>
    destinoDisponivel(acesso, perfil, href.split("?")[0].replace(/\/novo$/, "")) &&
    exige.every(permissao => acesso.permissoes.includes(permissao))
  );
}
