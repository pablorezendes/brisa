import type { ConfiguracaoFiscal, EmissaoAluguel } from "@prisma/client";
import type { DadosAluguel } from "./dados-aluguel";
import { normalizarEmail } from "../comunicacoes/dominio";
import { documentoFiscal, ErroFiscal, hashConfiguracaoFiscal, hashFiscal, lerParametrosFiscais,
  montarPayloadFiscal, MUNICIPIO_GOIANIA, textoFiscal } from "./dominio";
import { identificadorAluguel, type RegraContrato, type TributacaoLocacao } from "./eventos-aluguel";

export function validarPerfil(config: ConfiguracaoFiscal, regra: RegraContrato, locacao: TributacaoLocacao) {
  const p = lerParametrosFiscais(config.parametros);
  if (regra.tipo === "ADMINISTRACAO") {
    if (!p.codigoTributacaoNacional.startsWith("1712")) throw new ErroFiscal("Confira com a contabilidade o código de administração de bens de terceiros (17.12).");
  } else {
    if (!["RESIDENCIAL", "COMERCIAL"].includes(regra.tipo) || !/^02\d{4}$/.test(locacao.indicador)
      || !/^\d{3}$/.test(locacao.cst) || !/^\d{6}$/.test(locacao.classificacao)) {
      throw new ErroFiscal("Confira o indicador de operação da locação (02XXXX), o CST e a classificação IBS/CBS.");
    }
  }
  // A liberação de um serviço não habilita outro tipo de documento.
  return hashFiscal(["aluguel-v1", hashConfiguracaoFiscal({ ...config, ambiente: "HOMOLOGACAO" }),
    regra.tipo, regra.consumidorFinal, regra.tipo === "ADMINISTRACAO" ? null : locacao]);
}

export function prepararPrestacao(config: ConfiguracaoFiscal, evento: Pick<EmissaoAluguel, "origem" | "origemId" | "evento" | "data" | "contrato">,
  regra: RegraContrato, locacao: TributacaoLocacao, dados: DadosAluguel, agora = new Date()) {
  const perfilTeste = validarPerfil(config, regra, locacao);
  const propria = regra.tipo !== "ADMINISTRACAO";
  if ((dados.legado ? "WIDESYS:" : "BRISA:") + dados.contratoId !== evento.contrato)
    throw new ErroFiscal("O contrato da cobrança mudou. Verifique a origem.");
  if (evento.evento === "QUITACAO" && !dados.quitado) throw new ErroFiscal("A cobrança não está mais quitada.");
  if (!Number.isSafeInteger(dados.aluguel) || dados.aluguel <= 0) throw new ErroFiscal("Base de aluguel não identificada.");
  const tomador = propria ? dados.inquilino : dados.proprietario;
  if (!tomador) throw new ErroFiscal(propria ? "Confirme o inquilino único no contrato." : "Confirme o proprietário único e sua participação no contrato.");
  const documento = documentoFiscal(tomador.documento);
  if (documento === config.emitenteCnpj) throw new ErroFiscal("O tomador não pode ser a própria empresa emitente.");
  let email: string;
  try { email = normalizarEmail(tomador.email); } catch { throw new ErroFiscal("Cadastre um e-mail válido e único para o tomador."); }
  if (tomador.municipio && regra.ibge && tomador.municipio !== regra.ibge) throw new ErroFiscal("Município do tomador divergente da regra.");
  const taxa = dados.taxaBps;
  if (!propria && (!taxa || !Number.isInteger(taxa) || taxa < 1 || taxa > 10000)) throw new ErroFiscal("Confirme a taxa do Brisa para este empreendimento e competência.");
  const valor = propria ? dados.aluguel : Math.round(dados.aluguel * taxa! / 10000);
  const origemChave = identificadorAluguel(evento);
  const mes = dados.competencia.slice(5,7) + "/" + dados.competencia.slice(0,4);
  const descricao = (propria ? "Locação de imóvel " + (regra.tipo === "RESIDENCIAL" ? "residencial" : "não residencial")
    : "Serviço de administração de imóvel") + " · " + mes;
  const payload: Record<string, unknown> = montarPayloadFiscal(config, {
    origemChave, competencia: evento.data, valorServico: (valor / 100).toFixed(2), descricao,
    tomadorNome: tomador.nome, tomadorDocumento: documento, municipioTomador: regra.ibge || tomador.municipio,
    cepTomador: tomador.cep, logradouroTomador: tomador.logradouro, numeroTomador: tomador.numero,
    complementoTomador: tomador.complemento, bairroTomador: tomador.bairro, consumidorFinal: regra.consumidorFinal,
  }, agora);

  if (propria) {
    if (!dados.legado || !dados.proprietario || documentoFiscal(dados.proprietario.documento, true) !== config.emitenteCnpj)
      throw new ErroFiscal("Locação própria exige o emitente como proprietário único de 100% no contrato.");
    const imovel = dados.imovel;
    if (!imovel || imovel.municipio !== MUNICIPIO_GOIANIA || !/^\d{8}$/.test(imovel.cep))
      throw new ErroFiscal("Complete o endereço e o CEP do imóvel em Goiânia.");
    // NT 009. Uma única unidade, sem copropriedade, descontos ou despesas agregadas.
    delete payload.codigo_tributacao_municipal_iss;
    Object.assign(payload, {
      codigo_tributacao_nacional_iss: "990301", tributacao_iss: 4,
      codigo_nbs: regra.tipo === "RESIDENCIAL" ? "110021000" : "110022000",
      codigo_indicador_operacao: locacao.indicador, ibs_cbs_situacao_tributaria: locacao.cst,
      ibs_cbs_classificacao_tributaria: locacao.classificacao,
      codigo_municipio_imovel: Number(imovel.municipio), percentual_copropriedade: 100,
      valor_total_operacao_imovel: valor / 100,
      valor_total_desconto_incondicionado_imovel: 0, valor_total_desconto_condicionado_imovel: 0,
      unidades_imobiliarias: [{
        cep: Number(imovel.cep), logradouro: textoFiscal(imovel.logradouro, "Logradouro do imóvel", 255),
        numero: textoFiscal(imovel.numero, "Número do imóvel", 60), bairro: textoFiscal(imovel.bairro, "Bairro do imóvel", 60),
        ...(imovel.complemento ? { complemento: textoFiscal(imovel.complemento, "Complemento do imóvel", 156) } : {}),
      }],
    });
  }
  return { origemChave, perfilTeste, payload, email, documento, valor, descricao, propria };
}
