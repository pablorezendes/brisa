import type { ModeloRelatorio } from "./tipos";

const cadastro: ModeloRelatorio["permissoes"] = ["cadastros.ver", "cadastros.sensiveis"];
const carteira: ModeloRelatorio["permissoes"] = [...cadastro, "contratos.ver"];
const contratos: ModeloRelatorio["permissoes"] = [...carteira, "financeiro.ver"];
const temporada: ModeloRelatorio["permissoes"] = ["temporada.ver"];

export const catalogoCarteira: ModeloRelatorio[] = [
  {
    id: "inventario-imoveis", grupo: "Imóveis", titulo: "Inventário de imóveis",
    descricao: "Consulte cada unidade, seu tipo, empreendimento e situação contratual.",
    permissoes: carteira, modo: "atual",
  },
  {
    id: "ocupacao-empreendimento", grupo: "Imóveis", titulo: "Ocupação por empreendimento",
    descricao: "Compare quantas unidades têm contrato vigente e a taxa de ocupação de cada grupo.",
    permissoes: carteira, modo: "atual",
  },
  {
    id: "imoveis-sem-contrato", grupo: "Imóveis", titulo: "Imóveis sem contrato vigente",
    descricao: "Localize unidades sem contrato em vigor e veja quais têm vínculo pendente.",
    permissoes: carteira, modo: "atual",
  },
  {
    id: "proprietarios-imoveis", grupo: "Imóveis", titulo: "Imóveis por proprietário",
    descricao: "Confira os vínculos de propriedade registrados no Widesys e identifique o titular principal.",
    permissoes: cadastro, modo: "atual",
  },
  {
    id: "contratos-vigentes", grupo: "Contratos", titulo: "Contratos vigentes",
    descricao: "Consulte inquilinos, imóveis, datas de vigência e valores de aluguel da carteira atual.",
    permissoes: contratos, modo: "atual",
  },
  {
    id: "contratos-vencimentos", grupo: "Contratos", titulo: "Términos de contrato",
    descricao: "Planeje as renovações pela data final dos contratos ativos na origem.",
    permissoes: contratos, modo: "periodo",
  },
  {
    id: "contratos-reajustes", grupo: "Contratos", titulo: "Calendário de reajustes",
    descricao: "Veja o próximo reajuste informado pelo Widesys e os aniversários previstos no Brisa.",
    permissoes: contratos, modo: "mensal",
  },
  {
    id: "pessoas-papeis", grupo: "Cadastros", titulo: "Pessoas e empresas",
    descricao: "Consulte os papéis de cada cadastro ativo e a disponibilidade de documentos e contatos.",
    permissoes: cadastro, modo: "atual",
  },
  {
    id: "inquilinos", grupo: "Cadastros", titulo: "Inquilinos",
    descricao: "Veja quais inquilinos possuem documento, telefone e e-mail cadastrados.",
    permissoes: cadastro, modo: "atual",
  },
  {
    id: "fornecedores", grupo: "Cadastros", titulo: "Fornecedores e prestadores",
    descricao: "Confira o cadastro de fornecedores ativos, incluindo os criados no Brisa.",
    permissoes: cadastro, modo: "atual",
  },
  {
    id: "cadastros-incompletos", grupo: "Cadastros", titulo: "Pendências cadastrais",
    descricao: "Priorize pessoas e empresas sem CPF ou CNPJ informado ou sem nenhum canal de contato.",
    permissoes: cadastro, modo: "atual",
  },
  {
    id: "temporada-mensal", grupo: "Temporada", titulo: "Resultado mensal de temporada",
    descricao: "Acompanhe a evolução das receitas, dos gastos com limpeza e do resultado por competência.",
    permissoes: temporada, modo: "mensal",
  },
  {
    id: "temporada-unidades", grupo: "Temporada", titulo: "Resultado por unidade de temporada",
    descricao: "Compare o desempenho das unidades e identifique valores ainda sem unidade vinculada.",
    permissoes: temporada, modo: "mensal",
  },
  {
    id: "temporada-plataformas", grupo: "Temporada", titulo: "Receitas por plataforma",
    descricao: "Compare os canais de venda por valor recebido, participação e média por recebimento.",
    permissoes: temporada, modo: "mensal",
  },
  {
    id: "temporada-despesas", grupo: "Temporada", titulo: "Gastos de temporada por tipo",
    descricao: "Veja o peso de cada categoria no custo total, incluindo o serviço de limpeza.",
    permissoes: temporada, modo: "mensal",
  },
  {
    id: "temporada-limpezas", grupo: "Temporada", titulo: "Limpezas por unidade",
    descricao: "Confira por competência as quantidades, valores unitários, adicionais e custo total.",
    permissoes: temporada, modo: "mensal",
  },
];
