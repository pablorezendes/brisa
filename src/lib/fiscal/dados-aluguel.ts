import "server-only";
import type { Prisma } from "@prisma/client";
import { lerComposicao } from "@/lib/comissoes/composicao-widesys";
import { identificarEmpreendimento, planoContrato, rotulo } from "@/lib/comissoes/empreendimento-widesys";
import { carregarRegras, empreendimentosAtivos } from "@/lib/comissoes/regras";
import { normalizarEmail } from "@/lib/comunicacoes/dominio";
import { contemComissaoRestrita } from "@/lib/despesas/sigilo";
import { normalizar } from "@/lib/dominio/normalizacao";
import { dataValida } from "@/lib/dominio/periodo";
import { recursoEstaAtivo } from "@/lib/governanca/filtros";
import { apurarBaixasWidesysLocais } from "@/lib/unificacao/recebimentos-widesys-locais";
import { documentoFiscal, ErroFiscal, MUNICIPIO_GOIANIA } from "./dominio";
import { completarLacunas, emailPrincipal } from "./complementos";
import { identidade, lerDados, type Identidade } from "../atualizacao-cadastral/dados";

type Banco = Prisma.TransactionClient;
type Endereco = {
  cep: string; logradouro: string; numero: string; complemento: string;
  bairro: string; cidade: string; uf: string; municipio: string;
};
export type ClienteFiscal = Endereco & { nome: string; documento: string; email: string };
export type DadosAluguel = {
  contratoId: string; legado: boolean; competencia: string; aluguel: number; quitado: boolean;
  inquilino: ClienteFiscal | null; proprietario: ClienteFiscal | null; imovel: Endereco | null;
  empreendimentoId: string | null; taxaBps: number | null;
};

const camposEndereco = {
  cep: true, endereco: true, numeroEndereco: true, complementoEndereco: true, bairro: true, cidade: true, uf: true,
} as const;
const camposCliente = { ...camposEndereco, id: true, nome: true, cpfCnpj: true } as const;
const camposCaixa = { id: true, valor: true, tipo: true, data: true } as const;
type EnderecoBanco = Prisma.PessoaGetPayload<{ select: typeof camposEndereco }>;
type Cadastro = Prisma.PessoaGetPayload<{ select: typeof camposCliente }>;
type Entrada = Prisma.LancamentoCaixaGetPayload<{ select: typeof camposCaixa }>;

function indisponivel(): never {
  throw new ErroFiscal("Confira a identificação do aluguel e a situação do título, contrato e imóvel.");
}

function divergencia(): never {
  throw new ErroFiscal("A composição do aluguel ou o saldo do título precisa de conferência.");
}

function endereco(c: EnderecoBanco): Endereco {
  const cidade = c.cidade?.trim() ?? "";
  const uf = normalizar(c.uf);
  return {
    cep: (c.cep ?? "").replace(/[.\s-]/g, ""), logradouro: c.endereco ?? "", numero: c.numeroEndereco ?? "",
    complemento: c.complementoEndereco ?? "", bairro: c.bairro ?? "", cidade, uf,
    municipio: normalizar(cidade) === "GOIANIA" && uf === "GO" ? MUNICIPIO_GOIANIA : "",
  };
}

function cliente(p: Cadastro, contato?: string | null): ClienteFiscal {
  // Campos inválidos ficam em branco para correção. Não completar CPF/CNPJ,
  // e-mail ou endereço por semelhança de nome com outro cadastro.
  let documento = "";
  let email = "";
  try { documento = documentoFiscal(p.cpfCnpj); } catch { /* falta um documento válido */ }
  try { email = normalizarEmail(contato ?? ""); } catch { /* falta um destinatário único */ }
  return { ...endereco(p), nome: p.nome.trim(), documento, email };
}

/** A resposta do convite só entra nesta projeção depois de aprovada.
 * Quem chama já verificou se a pessoa e o vínculo continuam ativos. */
async function cadastroAprovado(tx: Banco, p: Identidade, documentoLocatario?: string | null): Promise<ClienteFiscal | null> {
  const aprovado = await tx.cadastroFiscalCliente.findUnique({ where: { pessoaId: p.id } });
  if (!aprovado) return null;
  if (aprovado.identidade !== identidade(p)) throw new ErroFiscal("A identificação mudou. Solicite uma nova atualização cadastral.");
  let dados;
  try { dados = lerDados(aprovado.dados); }
  catch { throw new ErroFiscal("Confira os dados da atualização cadastral aprovada."); }
  if (dados.cpfCnpj !== aprovado.documento ||
      [p.cpfCnpj, documentoLocatario].some(doc => doc?.trim() && documentoFiscal(doc) !== dados.cpfCnpj)) {
    throw new ErroFiscal("Confira o documento da atualização cadastral.");
  }
  return { ...cliente({ ...p, ...dados }, dados.email), municipio: dados.municipio };
}

function competencia(valor: string | null): string {
  if (!valor || !dataValida(valor.length === 7 ? valor + "-01" : valor)) {
    throw new ErroFiscal("Confira a competência do aluguel.");
  }
  return valor.slice(0, 7);
}

function conferirValores(aluguel: number, iptu: number, cond: number, recebido: number, taxa: number) {
  if (![aluguel, iptu, cond, recebido, taxa].every(v => Number.isSafeInteger(v) && v >= 0)
    || aluguel === 0 || taxa > 10000 || recebido > aluguel + iptu + cond) divergencia();
  return recebido === aluguel + iptu + cond;
}

async function conferirEntradas(tx: Banco, entradas: Entrada[], esperado: number) {
  if (entradas.some(e => e.tipo !== "ENTRADA" || e.valor <= 0)
    || entradas.reduce((s, e) => s + e.valor, 0) !== esperado) divergencia();
  if (entradas.length && await tx.recursoGovernado.findFirst({
    where: { status: { not: "ATIVO" }, OR: [
      { tipo: "CAIXA", origemId: { in: entradas.map(e => e.id) } },
      { tipo: "TITULO", origemId: { in: entradas.map(e => "BRISA:MOVIMENTO:" + e.id) } },
    ] }, select: { id: true },
  })) indisponivel();
}

async function recebimento(tx: Banco, id: string): Promise<DadosAluguel> {
  const r = await tx.recebimento.findUnique({
    where: { id }, select: {
      aluguelFiscal: true, criadoManualBrisa: true, origemAgregada: true, observacao: true,
      valor: true, iptu: true, cond: true, taxaComissaoBps: true, recebido: true, competencia: true, empreendimentoId: true,
      pagamentos: {
        where: {
          status: "CONFIRMADO", origem: "SICOOB", conciliadoEm: { not: null }, motivoPendencia: null,
          boleto: { is: { recebimentoId: id, ambienteBanco: "PRODUCAO", status: "LIQUIDADO", conciliacaoStatus: "CONCILIADO" } },
        },
        select: { valor: true },
      },
      entradasManuais: { select: camposCaixa },
      contrato: { select: {
        id: true, status: true, unidade: { select: { id: true, ativo: true, empreendimentoId: true, empreendimento: { select: { ativo: true } } } },
        locatario: { select: { ...camposCliente, email: true, pessoa: { select: {
          id: true, ativo: true, origem: true, legadoId: true, nome: true, cpfCnpj: true,
        } } } },
      } },
    },
  });
  if (!r?.aluguelFiscal || !r.criadoManualBrisa || r.origemAgregada || contemComissaoRestrita(r.observacao)) indisponivel();
  const { id: contratoId, status, unidade, locatario } = r.contrato;
  if (!["ativo", "acordo"].includes(status) || !unidade.ativo || !unidade.empreendimento.ativo
    || unidade.empreendimentoId !== r.empreendimentoId || !locatario
    || !await recursoEstaAtivo(tx, "CONTRATO", contratoId) || !await recursoEstaAtivo(tx, "UNIDADE", unidade.id)
    || !await recursoEstaAtivo(tx, "EMPREENDIMENTO", r.empreendimentoId) || !await recursoEstaAtivo(tx, "LOCATARIO", locatario.id)
    || locatario.pessoa && (!locatario.pessoa.ativo || !await recursoEstaAtivo(tx, "PESSOA", locatario.pessoa.id))) indisponivel();
  const pago = r.recebido ?? 0;
  const quitado = conferirValores(r.valor, r.iptu, r.cond, pago, r.taxaComissaoBps);
  // O boleto conciliado já atualizou recebido. Não somar novamente a baixa.
  if (r.pagamentos.some(p => p.valor <= 0)) divergencia();
  const banco = r.pagamentos.reduce((s, p) => s + p.valor, 0);
  await conferirEntradas(tx, r.entradasManuais, pago - banco);
  const aprovado = locatario.pessoa ? await cadastroAprovado(tx, locatario.pessoa, locatario.cpfCnpj) : null;
  return { contratoId, legado: false, competencia: competencia(r.competencia), aluguel: r.valor, quitado,
    inquilino: aprovado ?? cliente(locatario, locatario.email), proprietario: null, imovel: null,
    empreendimentoId: r.empreendimentoId, taxaBps: r.taxaComissaoBps };
}

async function pessoaAtiva(tx: Banco, where: Prisma.PessoaWhereUniqueInput): Promise<ClienteFiscal | null> {
  const p = await tx.pessoa.findUnique({
    where,
    select: { ...camposCliente, legadoId: true, origem: true, ativo: true, emails: { select: { email: true, principal: true } } },
  });
  if (!p?.ativo || !await recursoEstaAtivo(tx, "PESSOA", p.id)) return null;
  const aprovado = await cadastroAprovado(tx, p);
  if (aprovado) return aprovado;
  const email = emailPrincipal(p.emails);
  if (p.origem !== "WIDESYS") return cliente(p, email);
  const tomador = await completarLacunas(tx, { ...p, email });
  return cliente(tomador, tomador.email);
}

export async function proprietarioManual(tx: Banco, pessoaId: string): Promise<ClienteFiscal | null> {
  if (!pessoaId) return null;
  return pessoaAtiva(tx, { id: pessoaId, papeis: { some: { papel: "PROPRIETARIO" } } });
}

async function pessoa(tx: Banco, legadoId: string | null): Promise<ClienteFiscal | null> {
  if (!legadoId) return null;
  return await pessoaAtiva(tx, { origem_legadoId: { origem: "WIDESYS", legadoId } }) ?? indisponivel();
}

type Contraparte = { pessoaLegadoId: string | null; contrapartePapelOrigem: string | null };

async function contratoImportado(tx: Banco, chave: { id: string } | { legadoId: string }, titulo?: Contraparte) {
  const c = await tx.contratoLegado.findFirst({
    where: { ...chave, origem: "WIDESYS", statusImportacao: { in: ["STAGING", "RECONCILIADO", "PROMOVIDO"] } },
    select: { id: true, situacaoOrigem: true, imovelLegadoId: true, snapshot: true,
      partes: { where: { origem: "WIDESYS", papel: { in: ["INQUILINO", "PROPRIETARIO"] } },
        select: { papel: true, pessoaLegadoId: true, percentual: true, statusImportacao: true } },
    },
  });
  if (!c || !["VIGENTE", "ATIVO", "EM VIGOR"].includes(normalizar(c.situacaoOrigem).replace(/^[^A-Z0-9]+/, ""))
    || !await recursoEstaAtivo(tx, "CONTRATO_LEGADO", c.id)) indisponivel();
  const unidade = c.imovelLegadoId ? await tx.imovelLegado.findUnique({
    where: { origem_legadoId: { origem: "WIDESYS", legadoId: c.imovelLegadoId } },
    select: { ...camposEndereco, id: true, legadoId: true, nome: true, tipo: true, empreendimentoNome: true },
  }) : null;
  if (c.imovelLegadoId && (!unidade || !await recursoEstaAtivo(tx, "IMOVEL_LEGADO", unidade.id))) indisponivel();

  // Usar as partes do contrato. O proprietário atual do imóvel pode ser outro.
  const donos = c.partes.filter(p => p.papel === "PROPRIETARIO");
  const integrais = donos.filter(p => Number(p.percentual) === 100);
  const dono = integrais.length === 1 && donos.every(p => p.statusImportacao === "STAGING" && /^(100|0)(\.0+)?$/.test(p.percentual ?? ""))
    ? integrais[0].pessoaLegadoId : null;
  const locatarios = c.partes.filter(p => p.papel === "INQUILINO");
  const inquilino = locatarios.length === 1 && locatarios[0].statusImportacao === "STAGING" ? locatarios[0].pessoaLegadoId : null;
  const parte = titulo?.contrapartePapelOrigem;
  if (titulo && (parte === "PROPRIETARIO" ? !dono || titulo.pessoaLegadoId !== dono
    : parte === "INQUILINO" ? !inquilino || titulo.pessoaLegadoId !== inquilino
    : titulo.pessoaLegadoId && titulo.pessoaLegadoId !== dono && titulo.pessoaLegadoId !== inquilino)) indisponivel();
  return { unidade, plano: planoContrato(c.snapshot), dados: {
    contratoId: c.id, legado: true, inquilino: await pessoa(tx, inquilino), proprietario: await pessoa(tx, dono),
    imovel: unidade ? endereco(await completarLacunas(tx, unidade)) : null,
  } };
}

async function contaLegado(tx: Banco, id: string): Promise<DadosAluguel> {
  const conta = await tx.contaReceberContratoLegado.findUnique({
    where: { id }, select: {
      contratoLegadoId: true, valor: true, recebido: true, competencia: true, descricao: true, restrito: true,
      aluguel: { select: { iptu: true, cond: true, empreendimentoId: true, taxaBps: true, empreendimento: { select: { ativo: true } } } },
      baixas: { select: { valor: true, dataPagamento: true, lancamentoCaixa: { select: camposCaixa } } },
    },
  });
  if (!conta?.aluguel || conta.restrito || contemComissaoRestrita(conta.descricao)
    || !conta.aluguel.empreendimento.ativo || !await recursoEstaAtivo(tx, "EMPREENDIMENTO", conta.aluguel.empreendimentoId)) indisponivel();
  const { iptu, cond, taxaBps, empreendimentoId } = conta.aluguel;
  const aluguel = conta.valor - iptu - cond;
  const quitado = conferirValores(aluguel, iptu, cond, conta.recebido, taxaBps);
  if (conta.baixas.some(b => b.valor !== b.lancamentoCaixa.valor || b.dataPagamento !== b.lancamentoCaixa.data)) divergencia();
  await conferirEntradas(tx, conta.baixas.map(b => b.lancamentoCaixa), conta.recebido);
  const contrato = await contratoImportado(tx, { id: conta.contratoLegadoId });
  return { ...contrato.dados, competencia: competencia(conta.competencia), aluguel, quitado, empreendimentoId, taxaBps };
}

const filtroTitulo = { origem: "WIDESYS", escopo: "TITULO_RECEBER", natureza: "RECEBER", statusImportacao: "STAGING",
  situacaoNormalizada: { in: ["PENDENTE", "VENCIDO", "PARCIAL", "PAGO"] } };

function planoDeAluguel(t: { planoContaRotulo: string | null; tipoCobrancaRotulo: string | null }) {
  return /^ALUGUEL(?: |$)/.test(rotulo(t.planoContaRotulo)) && !contemComissaoRestrita([t.planoContaRotulo, t.tipoCobrancaRotulo]);
}

/** Triagem barata do evento. A composição completa é revalidada antes da emissão. */
export async function ehAluguelImportado(tx: Banco, origemId: string): Promise<boolean> {
  const t = await tx.tituloFinanceiroLegado.findFirst({
    where: { id: origemId, ...filtroTitulo }, select: { planoContaRotulo: true, tipoCobrancaRotulo: true },
  });
  return !!t && planoDeAluguel(t);
}

async function tituloWidesys(tx: Banco, id: string): Promise<DadosAluguel> {
  const t = await tx.tituloFinanceiroLegado.findFirst({
    where: { id, ...filtroTitulo },
    select: {
      id: true, escopo: true, legadoId: true, contratoLegadoId: true, pessoaLegadoId: true, contrapartePapelOrigem: true,
      planoContaRotulo: true, tipoCobrancaRotulo: true, competencia: true, vencimento: true, situacaoNormalizada: true,
      statusImportacao: true, snapshot: true, valorDevido: true, valorAberto: true, valorPago: true, juros: true, multa: true, desconto: true,
      recebimentosLocais: { include: { lancamentoCaixa: { select: camposCaixa } } },
      comissaoHistorica: { select: { acao: true, empreendimentoId: true, taxaBps: true, base: true } },
    },
  });
  if (!t || !planoDeAluguel(t) || !t.contratoLegadoId || !t.recebimentosLocais.length || t.recebimentosLocais.some(b => b.restrito)) indisponivel();
  const comp = lerComposicao(t);
  const aluguel = comp.aluguel;
  // O detalhe não informa a natureza fiscal do desconto. Não presumir que
  // um abatimento da cobrança reduz a locação em vez dos repasses.
  if (comp.semAluguel || comp.motivo || comp.abatimento || aluguel <= 0 || !t.valorDevido) divergencia();

  // O mesmo pagamento pode voltar na próxima captura. A projeção do financeiro
  // reconhece o espelho e mantém a base conhecida na primeira baixa do Brisa.
  const baixas = await tx.baixaFinanceiraLegado.findMany({
    where: { origem: "WIDESYS", escopo: "BAIXA_RECEBER", tituloEscopo: t.escopo, tituloLegadoId: t.legadoId },
    select: { id: true, escopo: true, tituloEscopo: true, tituloLegadoId: true, movimentoLegadoId: true, importadoEm: true,
      statusImportacao: true, estornada: true, valor: true, dataPagamento: true, forma: true },
  });
  const apurado = apurarBaixasWidesysLocais([t], t.recebimentosLocais, baixas, []).porTitulo.get(t.id);
  if (!apurado || apurado.revisarOrigem || apurado.devido !== t.valorDevido || apurado.pago + apurado.aberto !== apurado.devido
    || t.recebimentosLocais.some(b => b.valor !== b.lancamentoCaixa.valor || b.dataPagamento !== b.lancamentoCaixa.data)) divergencia();
  await conferirEntradas(tx, t.recebimentosLocais.map(b => b.lancamentoCaixa), t.recebimentosLocais.reduce((s, b) => s + b.valor, 0));
  const contrato = await contratoImportado(tx, { legadoId: t.contratoLegadoId }, t);
  const mes = competencia(t.competencia ?? t.vencimento);
  const grupo = identificarEmpreendimento(t.planoContaRotulo!, contrato.unidade, await empreendimentosAtivos(tx), contrato.plano);
  const salva = t.comissaoHistorica;
  let taxaBps: number | null = null;
  if (grupo.id && salva && salva.acao !== "DESFAZER") {
    if (salva.acao !== "EXCLUIR" && salva.empreendimentoId === grupo.id && salva.base === aluguel) taxaBps = salva.taxaBps;
  } else if (grupo.id) taxaBps = (await carregarRegras(tx)).resolver(grupo.id, mes).taxaBps;
  return { ...contrato.dados, competencia: mes, aluguel, quitado: apurado.aberto === 0, empreendimentoId: grupo.id, taxaBps };
}

/** Somente leitura e para uso interno. O chamador valida a política fiscal e o tomador. */
export async function dadosAluguel(tx: Banco, origem: string, origemId: string): Promise<DadosAluguel> {
  const fonte = origem === "TITULO_WIDESYS" ? "WIDESYS" : "BRISA";
  if (!origemId || !await recursoEstaAtivo(tx, "TITULO", fonte + ":RECEBER:" + origemId)) indisponivel();
  if (origem === "RECEBIMENTO") return recebimento(tx, origemId);
  if (origem === "CONTA_LEGADO") return contaLegado(tx, origemId);
  if (origem === "TITULO_WIDESYS") return tituloWidesys(tx, origemId);
  return indisponivel();
}
