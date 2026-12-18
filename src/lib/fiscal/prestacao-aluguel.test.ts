import type { ConfiguracaoFiscal, Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { dadosAluguel, proprietarioManual, type ClienteFiscal, type DadosAluguel } from "./dados-aluguel";
import { chaveFiscal, ErroFiscal, MUNICIPIO_GOIANIA, PARAMETROS_VAZIOS } from "./dominio";
import type { RegraContrato } from "./eventos-aluguel";
import { prepararPrestacao, validarPerfil } from "./prestacao-aluguel";

vi.mock("server-only", () => ({}));

// Cadastros e parâmetros fictícios. Não são recomendações de enquadramento.
const agora = new Date("2026-12-18T13:30:00Z");
const parametros = {
  ...PARAMETROS_VAZIOS, codigoTributacaoNacional: "171201", codigoTributacaoMunicipal: "023",
  codigoNbs: "115022000", opcaoSimples: "1", regimeEspecial: "0", codigoIndicadorOperacao: "100301",
  cstIbsCbs: "000", classificacaoIbsCbs: "000001", tributosModo: "NAO_INFORMAR", serieDps: "4", proximoDps: "73",
};
const config: ConfiguracaoFiscal = {
  id: "goiania", provedor: "FOCUS", ambiente: "HOMOLOGACAO", habilitada: true, homologacaoValidada: false,
  emitenteCnpj: "11222333000181", inscricaoMunicipal: "123", razaoSocial: "Emitente fictícia",
  codigoMunicipio: MUNICIPIO_GOIANIA, parametros: JSON.stringify(parametros),
  atualizadoPor: "admin", criadoEm: agora, atualizadoEm: agora,
};
const tributacao = { indicador: "020101", cst: "200", classificacao: "200001" };
const administracao: RegraContrato = { tipo: "ADMINISTRACAO", consumidorFinal: "0", ibge: "", proprietarioId: "" };
const propria: RegraContrato = { ...administracao, tipo: "RESIDENCIAL", consumidorFinal: "1" };
const evento = { origem: "CONTA_LEGADO", origemId: "conta-1", evento: "FATURAMENTO", data: "2026-12-12", contrato: "WIDESYS:c1" };
const imovel = {
  logradouro: "Rua do imóvel", numero: "42", bairro: "Centro", complemento: "Unidade 3",
  cidade: "Goiânia", uf: "GO", cep: "74000000", municipio: MUNICIPIO_GOIANIA,
};
const proprietario: ClienteFiscal = {
  ...imovel, logradouro: "Rua do proprietário", nome: "Proprietário de teste",
  documento: "12.345.678/0001-95", email: "Proprietario@empresa.example",
};
const inquilino: ClienteFiscal = {
  ...imovel, logradouro: "Rua do inquilino", nome: "Inquilino de teste",
  documento: "529.982.247-25", email: "Inquilino@destino.example",
};
const dados: DadosAluguel = {
  contratoId: "c1", legado: true, competencia: "2026-11", aluguel: 256005, quitado: false,
  inquilino, proprietario, imovel, empreendimentoId: "empreendimento-1", taxaBps: 1000,
};
const dadosProprios = { ...dados, proprietario: { ...proprietario, documento: config.emitenteCnpj }, taxaBps: null };

describe("NFS-e da administração de imóveis", () => {
  it("usa a taxa do Brisa sobre o aluguel e endereça a nota ao proprietário", () => {
    const nota = prepararPrestacao(config, evento, administracao, tributacao, dados, agora);
    expect(nota).toMatchObject({ propria: false, valor: 25601, documento: "12345678000195", email: "proprietario@empresa.example" });
    expect(nota.payload).toMatchObject({
      cnpj_tomador: "12345678000195", razao_social_tomador: proprietario.nome, logradouro_tomador: proprietario.logradouro,
      valor_servico: 256.01, tributacao_iss: 1, consumidor_final: 0, codigo_tributacao_municipal_iss: "023",
      codigo_tributacao_nacional_iss: parametros.codigoTributacaoNacional, codigo_nbs: parametros.codigoNbs,
      codigo_indicador_operacao: parametros.codigoIndicadorOperacao, numero_dps: 73, serie_dps: 4,
      data_competencia: evento.data, descricao_servico: expect.stringContaining("11/2026"),
    });
    expect(JSON.stringify(nota.payload)).not.toMatch(/inquilino|52998224725|email|@|unidades_imobiliarias|taxaBps|comiss|empreendimento-1|conta-1/i);
    const outraTaxa = prepararPrestacao(config, evento, administracao, tributacao, { ...dados, taxaBps: 875 }, agora);
    expect(outraTaxa.valor).toBe(22400);
  });

  it("integra a baixa confirmada do Sicoob com o cadastro Brisa sem somar de novo a baixa, o IPTU ou o condomínio", async () => {
    const cadastro = {
      id: "dono", ativo: true, nome: proprietario.nome, cpfCnpj: proprietario.documento,
      emails: [{ principal: true, email: proprietario.email }], cep: proprietario.cep, bairro: "Centro",
      cidade: "Goiânia", uf: "GO", endereco: "Rua do proprietário", numeroEndereco: "42",
    };
    const tx = {
      recursoGovernado: { findUnique: vi.fn().mockResolvedValue(null) },
      pessoa: { findUnique: vi.fn().mockResolvedValue(cadastro) },
      cadastroFiscalCliente: { findUnique: vi.fn().mockResolvedValue(null) },
      recebimento: { findUnique: vi.fn().mockResolvedValue({
        aluguelFiscal: true, criadoManualBrisa: true, origemAgregada: false, observacao: null,
        empreendimentoId: "e", competencia: "2026-11", valor: 150000, iptu: 25000, cond: 50000, taxaComissaoBps: 1000,
        recebido: 225000, entradasManuais: [], pagamentos: [{ valor: 225000 }],
        contrato: {
          id: "c1", status: "ativo", unidade: { id: "u", ativo: true, empreendimentoId: "e", empreendimento: { ativo: true } },
          locatario: { id: "l", nome: inquilino.nome, cpfCnpj: inquilino.documento, email: inquilino.email },
        },
      }) },
    } as unknown as Prisma.TransactionClient;
    const origem = { ...evento, contrato: "BRISA:c1", origem: "RECEBIMENTO", evento: "QUITACAO" };
    const dadosBanco = await dadosAluguel(tx, origem.origem, origem.origemId);
    expect(vi.mocked(tx.recebimento.findUnique).mock.calls[0][0]).toMatchObject({
      where: { id: origem.origemId },
      select: { pagamentos: { where: {
        origem: "SICOOB", status: "CONFIRMADO", conciliadoEm: { not: null }, motivoPendencia: null,
        boleto: { is: {
          recebimentoId: origem.origemId, ambienteBanco: "PRODUCAO", status: "LIQUIDADO", conciliacaoStatus: "CONCILIADO",
        } },
      } } },
    });
    expect(dadosBanco).toMatchObject({ legado: false, quitado: true, aluguel: 150000, proprietario: null });
    const regra = { ...administracao, proprietarioId: "dono" };
    const dono = await proprietarioManual(tx, regra.proprietarioId);
    const nota = prepararPrestacao(config, origem, regra, tributacao, { ...dadosBanco, proprietario: dono }, agora);
    expect(nota.payload.valor_servico).toBe(150);
    expect(nota.email).toBe("proprietario@empresa.example");
  });

  it.each([null, 0, -1, 0.5, 10001])("bloqueia taxa ausente ou inválida (%s), sem taxa presumida", taxaBps => {
    expect(() => prepararPrestacao(config, evento, administracao, tributacao, { ...dados, taxaBps }, agora)).toThrow(/taxa do Brisa/);
  });

  it("rejeita operação diversa da administração e impede que a emitente tome o próprio serviço", () => {
    const outra = { ...config, parametros: JSON.stringify({ ...parametros, codigoTributacaoNacional: "010701" }) };
    expect(() => prepararPrestacao(outra, evento, administracao, tributacao, dados, agora)).toThrow(/17\.12/);
    expect(() => prepararPrestacao(config, evento, administracao, tributacao, dadosProprios, agora)).toThrow(/própria empresa/);
  });
});

describe("NFS-e de locação própria", () => {
  it.each([["RESIDENCIAL", "110021000"], ["COMERCIAL", "110022000"]] as const)(
    "separa a operação %s e fatura o aluguel ao inquilino, mesmo sem taxa de administração", (tipo, nbs) => {
      const nota = prepararPrestacao(config, evento, { ...propria, tipo }, tributacao, dadosProprios, agora);
      expect(nota).toMatchObject({ propria: true, valor: 256005, email: "inquilino@destino.example", documento: "52998224725" });
      expect(nota.payload).toMatchObject({
        razao_social_tomador: inquilino.nome, cpf_tomador: "52998224725", logradouro_tomador: inquilino.logradouro,
        valor_servico: 2560.05, valor_total_operacao_imovel: 2560.05, consumidor_final: 1,
        codigo_municipio_imovel: 5208707, percentual_copropriedade: 100,
        codigo_tributacao_nacional_iss: "990301", tributacao_iss: 4, codigo_nbs: nbs,
        codigo_indicador_operacao: tributacao.indicador, ibs_cbs_situacao_tributaria: tributacao.cst,
        ibs_cbs_classificacao_tributaria: tributacao.classificacao,
        unidades_imobiliarias: [{ cep: 74000000, numero: "42", logradouro: imovel.logradouro, bairro: "Centro", complemento: "Unidade 3" }],
      });
      expect(nota.payload).not.toHaveProperty("codigo_tributacao_municipal_iss");
      expect(JSON.stringify(nota.payload)).not.toMatch(/proprietário|cnpj_tomador|email|@|taxaBps|comiss|empreendimento-1/i);
    },
  );

  it.each([
    { inquilino: null }, { proprietario: null }, { proprietario }, { imovel: null },
    { imovel: { ...imovel, municipio: "3550308" } }, { imovel: { ...imovel, cep: "" } }, { imovel: { ...imovel, numero: "" } },
  ])("não presume proprietário, tomador nem endereço quando falta prova (caso %$)", alteracao => {
    expect(() => prepararPrestacao(config, evento, propria, tributacao, { ...dadosProprios, ...alteracao }, agora)).toThrow(ErroFiscal);
  });

  it("não habilita locação própria em contrato Brisa sem comprovação Widesys", () => {
    const origem = { ...evento, origem: "RECEBIMENTO", contrato: "BRISA:c1" };
    expect(() => prepararPrestacao(config, origem, propria, tributacao, { ...dadosProprios, legado: false }, agora)).toThrow(/100%/);
  });

  it.each([{ indicador: "100301" }, { cst: "20" }, { classificacao: "" }])("não reutiliza tributação de serviço para %j", campos => {
    expect(() => prepararPrestacao(config, evento, propria, { ...tributacao, ...campos }, dadosProprios, agora)).toThrow(/IBS/);
  });
});

describe("identidade e proteção da prestação fiscal", () => {
  it("faturamento e quitação compartilham a chave da cobrança, sem confundir outras contas ou ambientes", () => {
    const faturado = prepararPrestacao(config, evento, administracao, tributacao, dados, agora);
    const pago = prepararPrestacao(config, { ...evento, evento: "QUITACAO", data: "2026-12-18" }, administracao, tributacao, { ...dados, quitado: true }, agora);
    const outro = prepararPrestacao(config, { ...evento, origemId: "conta-2" }, administracao, tributacao, dados, agora);
    expect(pago.origemChave).toBe(faturado.origemChave);
    expect(chaveFiscal(config, pago.origemChave)).not.toBe(chaveFiscal(config, outro.origemChave));
    expect(chaveFiscal(config, pago.origemChave)).not.toBe(chaveFiscal({ ...config, ambiente: "PRODUCAO" }, pago.origemChave));
  });

  it("distingue os perfis homologados sem invalidá-los ao avançar a numeração DPS", () => {
    const perfil = validarPerfil(config, propria, tributacao);
    const numeracao = { ...config, ambiente: "PRODUCAO", parametros: JSON.stringify({ ...parametros, proximoDps: "99" }) };
    expect(validarPerfil(numeracao, propria, tributacao)).toBe(perfil);
    expect(validarPerfil(config, administracao, tributacao)).not.toBe(perfil);
    expect(validarPerfil(config, { ...propria, tipo: "COMERCIAL" }, tributacao)).not.toBe(perfil);
    expect(validarPerfil(config, { ...propria, consumidorFinal: "0" }, tributacao)).not.toBe(perfil);
    expect(validarPerfil(config, propria, { ...tributacao, indicador: "020202" })).not.toBe(perfil);
  });

  it("bloqueia contrato trocado, baixa parcial e competência futura", () => {
    expect(() => prepararPrestacao(config, { ...evento, contrato: "WIDESYS:c2" }, administracao, tributacao, dados, agora)).toThrow(/contrato/);
    expect(() => prepararPrestacao(config, { ...evento, evento: "QUITACAO" }, administracao, tributacao, dados, agora)).toThrow(/quitada/);
    expect(() => prepararPrestacao(config, { ...evento, data: "2026-12-19" }, administracao, tributacao, dados, agora)).toThrow(/futura/);
  });

  it.each([0, -1, 2.5, Number.NaN])("rejeita base de aluguel inválida (%s)", aluguel => {
    expect(() => prepararPrestacao(config, evento, administracao, tributacao, { ...dados, aluguel }, agora)).toThrow(/Base de aluguel/);
  });

  it("exige consumidor final explícito e IBGE quando o município do tomador não está identificado", () => {
    const cliente = { ...dados, proprietario: { ...proprietario, municipio: "" } };
    const regra = { ...administracao, ibge: "3550308" };
    expect(prepararPrestacao(config, evento, regra, tributacao, cliente, agora).payload.codigo_municipio_tomador).toBe(3550308);
    expect(() => prepararPrestacao(config, evento, administracao, tributacao, cliente, agora)).toThrow(/Município/);
    expect(() => prepararPrestacao(config, evento, regra, tributacao, dados, agora)).toThrow(/divergente/);
    expect(() => prepararPrestacao(config, evento, { ...administracao, consumidorFinal: "" }, tributacao, dados, agora)).toThrow(ErroFiscal);
  });

  it("não usa o inquilino como alternativa e não devolve dados pessoais em mensagens de erro", () => {
    for (const dono of [null, { ...proprietario, documento: "00000000000" }, { ...proprietario, email: "a@exemplo.test,b@exemplo.test" }]) {
      const executar = () => prepararPrestacao(config, evento, administracao, tributacao, { ...dados, proprietario: dono }, agora);
      expect(executar).toThrow(ErroFiscal);
      expect(executar).not.toThrow(/@|00000000000|Proprietário de teste|Inquilino de teste/);
    }
  });
});
