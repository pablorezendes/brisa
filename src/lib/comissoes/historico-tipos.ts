/** Dados acessíveis somente na área administrativa de comissões. Dinheiro em centavos. */
export type ItemHistorico = {
  id: string; versao: string; legadoId: string; mes: string; plano: string; imovel: string | null;
  recebido: number; aluguel: number; iptu: number; cond: number; outros: number; acrescimos: number; abatimento: number;
  base: number | null; taxaBps: number | null; comissao: number | null;
  empreendimentoId: string | null; empreendimento: string | null;
  estado: "AUTOMATICO" | "REVISADO" | "PENDENTE" | "FORA";
  motivo: string; manual: boolean; fechado: boolean;
  evidencia?: string;
};

export type EscolhaHistorico = {
  id: string; versao: string; acao: "CONFIRMAR" | "EXCLUIR" | "DESFAZER";
  empreendimentoId?: string; base?: number; percentual?: string;
};
