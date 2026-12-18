import "server-only";
import { prisma } from "../db";
import { ErroFiscal, hashConfiguracaoFiscal } from "./dominio";
import { situacaoEmailFiscal } from "./email-automatico";
import { lerSelecao, versaoRegra } from "./eventos-aluguel";
import { opcoesAluguel, validarContratos, validarTransmissao } from "./politica-aluguel";

/** A autorização vale somente para o emitente, ambiente e seleção apresentados ao administrador. */
export async function gerenciarAlugueis(form: FormData, usuarioId: string) {
  function campo(nome: string) {
    const valor = form.get(nome);
    return typeof valor === "string" ? valor.trim() : "";
  }
  const acao = campo("acao");
  const id = "goiania";
  if (acao === "pausar") {
    await prisma.automacaoFiscal.updateMany({ where: { id, ativa: true }, data: { ativa: false, autorizadoPor: usuarioId } });
    return "Automação pausada. Pedidos já enviados ao provedor podem ser concluídos.";
  }
  if (!["ativar", "salvar", "revalidar"].includes(acao)) throw new ErroFiscal("Ação inválida.");
  if (acao !== "salvar" && campo("confirmar") !== "on") throw new ErroFiscal("Marque a confirmação antes de prosseguir.");
  const email = acao === "salvar" ? null : await situacaoEmailFiscal();
  return prisma.$transaction(async tx => {
    const auto = await tx.automacaoFiscal.findUnique({ where: { id } });
    const config = await tx.configuracaoFiscal.findUnique({ where: { id } });
    const configHash = config ? hashConfiguracaoFiscal(config) : "";
    if (campo("versao") !== (auto?.atualizadoEm.toISOString() ?? "") || campo("configHash") !== configHash)
      throw new ErroFiscal("A configuração mudou. Atualize a tela e confira as regras.");
    if (acao !== "salvar") {
      if (process.env.FISCAL_FILA_ATIVA !== "1") throw new ErroFiscal("Ative o processamento fiscal no servidor.");
      if (!config?.habilitada) throw new ErroFiscal("Cadastre o emitente e habilite a transmissão neste ambiente.");
      if (config.ambiente === "PRODUCAO" && !email?.pronto) throw new ErroFiscal(email?.motivo ?? "Confira o canal de e-mail.");
    }
    if (acao === "revalidar") {
      const e = await tx.emissaoAluguel.findUnique({ where: { id: campo("item") } });
      if (!e || e.estado !== "PENDENCIA" || e.reserva || e.enviadoEm || e.atualizadoEm.toISOString() !== campo("versaoItem"))
        throw new ErroFiscal("Item indisponível para revalidação. Confira o histórico.");
      const regra = auto && lerSelecao(auto.contratos)[e.contrato];
      if (!auto?.ativa || !regra || !config || auto.configHash !== configHash || config.ambiente !== e.ambiente || auto.ambiente !== e.ambiente)
        throw new ErroFiscal("Confira o ambiente e a autorização deste contrato.");
      if (e.notaId) {
        const nota = await tx.notaFiscalServico.findUnique({ where: { id: e.notaId } });
        if (!nota || !["PROCESSANDO", "INCERTA", "TRANSMITINDO", "AUTORIZADA"].includes(nota.status)
            || nota.chaveIdempotencia !== e.chave || nota.configHash !== configHash || e.regraHash !== versaoRegra(auto, regra))
          throw new ErroFiscal("Confira a referência e a regra original com o provedor. Não gere outra nota.");
      }
      const retomada = await tx.emissaoAluguel.updateMany({
        where: { id: e.id, estado: "PENDENCIA", atualizadoEm: e.atualizadoEm, reserva: null },
        data: { estado: e.notaId ? "CONSULTAR" : "AGUARDANDO", tentativas: 0, motivo: null, proximaEm: new Date(), regraHash: versaoRegra(auto, regra) },
      });
      if (!retomada.count) throw new ErroFiscal("Esta pendência já mudou.");
      return "Revalidação agendada para a mesma cobrança.";
    }
    const regras = validarContratos(await opcoesAluguel(tx), campo("contratos"));
    const locacao = { indicador: campo("indicador"), cst: campo("cst"), classificacao: campo("classificacao") };
    if (!/^(02\d{4})?$/.test(locacao.indicador) || !/^(\d{3})?$/.test(locacao.cst) || !/^(\d{6})?$/.test(locacao.classificacao))
      throw new ErroFiscal("Confira os três códigos de locação própria ou deixe-os em branco para preencher depois.");
    const ativa = acao === "ativar";
    if (ativa && config) {
      const perfis = new Map(Object.values(regras).map(r => [r.tipo + r.consumidorFinal, r]));
      if (!perfis.size) throw new ErroFiscal("Selecione ao menos um contrato antes de ativar.");
      for (const regra of perfis.values()) await validarTransmissao(tx, config, regra, locacao);
    }
    const dados = { ativa, ambiente: config?.ambiente ?? "HOMOLOGACAO", configHash,
      contratos: JSON.stringify(regras), locacao: JSON.stringify(locacao), autorizadoPor: usuarioId };
    await tx.automacaoFiscal.upsert({ where: { id }, create: { id, ...dados }, update: dados });
    if (!ativa) return "Regras salvas. A emissão automática está desligada.";
    return dados.ambiente === "PRODUCAO" ? "Produção ativa nos contratos selecionados." : "Testes ativados. Os clientes não receberão e-mails.";
  }, { timeout: 15000 });
}
