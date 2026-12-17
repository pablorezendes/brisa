import "server-only";
import { dataValida, formatarDataCurta, hojeISO, mesesEntre } from "../dominio/periodo";
import { catalogoCarteira } from "./carteira-catalogo";
import { lerCarteira, type Carteira } from "./carteira-dados";
import { montarTemporada } from "./carteira-temporada";
import { rotuloJanela, type JanelaFluxo } from "./fluxo";
import { rotuloCompetencias } from "./montar";
import type { Relatorio } from "./tipos";
import { coluna, dinheiro, linha, numero, percentual, taxa, unitario, type Tabela } from "./carteira-tabela";

const sim = (valor: boolean) => valor ? "Sim" : "Não";
const ordenar = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });
const papeis: Record<string, string> = {
  PROPRIETARIO: "Proprietário", INQUILINO: "Inquilino", FORNECEDOR: "Fornecedor",
  FIADOR: "Fiador", CORRETOR: "Corretor", PRECADASTRO: "Pré-cadastro",
  COMPRADOR: "Comprador", INTERESSADO: "Interessado", BENEFICIARIO: "Beneficiário",
};

function pessoas(id: string, { cadastros }: Carteira): Tabela {
  const itens = cadastros.filter(p => {
    if (id === "cadastros-incompletos") return !p.documento || (!p.email && !p.telefone);
    if (id === "inquilinos") return p.papeis.includes("INQUILINO");
    if (id === "fornecedores") return p.papeis.includes("FORNECEDOR");
    return true;
  }).sort((a, b) => ordenar(a.nome, b.nome));
  return {
    filtros: "Cadastros ativos. As colunas indicam o preenchimento, sem expor documentos e contatos.",
    resumo: [numero("Cadastros", itens.length), numero("Sem documento", itens.filter(p => !p.documento).length),
      numero("Sem contato", itens.filter(p => !p.email && !p.telefone).length)],
    colunas: [coluna("Nome", 255), coluna("Papéis", 185), coluna("Origem", 110),
      coluna("CPF/CNPJ", 80), coluna("E-mail", 80), coluna("Telefone", 80)],
    linhas: itens.map(p => linha(p.nome, p.papeis.map(v => Object.hasOwn(papeis, v) ? papeis[v] : "Outro").join(", "),
      p.origem, sim(p.documento), sim(p.email), sim(p.telefone))),
  };
}

function imoveis(id: string, { inventario, proprietarios }: Carteira): Tabela {
  if (id === "proprietarios-imoveis") {
    const itens = proprietarios.sort((a, b) => ordenar(a.titular.nome, b.titular.nome)
      || ordenar(a.imovel.empreendimento, b.imovel.empreendimento) || ordenar(a.imovel.nome, b.imovel.nome));
    return {
      filtros: "Propriedade atual no cadastro do imóvel. Cada imóvel pode ter mais de um titular.",
      resumo: [numero("Proprietários", new Set(itens.map(p => p.titular)).size),
        numero("Imóveis", new Set(itens.map(p => p.imovel)).size), numero("Vínculos", itens.length)],
      colunas: [coluna("Proprietário", 275), coluna("Empreendimento", 200), coluna("Imóvel", 225), coluna("Principal", 90)],
      linhas: itens.map(p => linha(p.titular.nome, p.imovel.empreendimento, p.imovel.nome, sim(p.principal))),
    };
  }
  const itens = inventario.filter(i => id !== "imoveis-sem-contrato" || !i.contratos)
    .sort((a, b) => ordenar(a.empreendimento, b.empreendimento) || ordenar(a.nome, b.nome));
  const ocupados = itens.filter(i => i.contratos > 0).length;
  const sem = itens.length - ocupados;
  const resumo = [numero("Imóveis", itens.length), numero("Com contrato", ocupados),
    numero("Sem contrato", sem), percentual("Ocupação", taxa(ocupados, itens.length))];
  if (id === "ocupacao-empreendimento") {
    const grupos = new Map<string, { nome: string; origem: string; total: number; com: number }>();
    for (const imovel of itens) {
      const g = grupos.get(imovel.grupo) ?? { nome: imovel.empreendimento, origem: imovel.origem, total: 0, com: 0 };
      g.total++;
      if (imovel.contratos) g.com++;
      if (g.origem !== imovel.origem) g.origem = "Brisa + Widesys";
      grupos.set(imovel.grupo, g);
    }
    return {
      filtros: "Ocupação por contrato vigente. Cada unidade conta uma vez, inclusive com vários contratos.",
      resumo,
      colunas: [coluna("Empreendimento", 240), coluna("Origem", 130), coluna("Imóveis", 85, "numero"),
        coluna("Com contrato", 115, "numero"), coluna("Sem contrato", 115, "numero"), coluna("Ocupação", 105, "percentual")],
      linhas: [...grupos.values()].map(g => linha(g.nome, g.origem, g.total, g.com, g.total - g.com, taxa(g.com, g.total))),
    };
  }
  const pendentes = itens.filter(i => !i.contratos && i.pendente).length;
  return {
    filtros: "Base atual. Confirme a disponibilidade física antes de oferecer uma unidade sem contrato vigente.",
    resumo: id === "imoveis-sem-contrato" ? [numero("Sem contrato vigente", sem), numero("Com pendência", pendentes),
      numero("Empreendimentos", new Set(itens.map(i => i.grupo)).size)] : resumo,
    colunas: [coluna("Empreendimento", 175), coluna("Imóvel", 185), coluna("Tipo", 100),
      coluna("Origem", 110), coluna("Contratos", 75, "numero"), coluna("Situação", 145)],
    linhas: itens.map(i => linha(i.empreendimento, i.nome, i.tipo, i.origem, i.contratos,
      i.contratos ? "Com contrato" : i.pendente ? "Vínculo pendente" : "Sem contrato vigente")),
  };
}

function contratos(id: string, { locacoes }: Carteira, janela: JanelaFluxo): Tabela {
  if (id === "contratos-reajustes") {
    const meses = mesesEntre(janela.de.slice(0, 7), janela.ate.slice(0, 7));
    const itens = locacoes.flatMap(c => meses.filter(mes => {
      if (c.inicio && c.inicio.slice(0, 7) > mes || c.fim && c.fim.slice(0, 7) < mes) return false;
      if (c.mesReajuste) return c.mesReajuste === Number(mes.slice(5)) && c.inicio?.slice(0, 7) !== mes;
      return dataValida(c.reajuste) && c.reajuste.slice(0, 7) === mes
        && (!c.inicio || c.reajuste >= c.inicio) && (!c.fim || c.reajuste <= c.fim);
    }).map(mes => ({ c, mes }))).sort((a, b) => ordenar(a.mes, b.mes) || ordenar(a.c.reajuste ?? "", b.c.reajuste ?? ""));
    return {
      filtros: "O Brisa projeta o mês anual. Para o Widesys, vale apenas a data informada. Nenhum valor é alterado.",
      resumo: [numero("Reajustes", itens.length), numero("Contratos distintos", new Set(itens.map(i => i.c)).size),
        numero("Com data definida", itens.filter(i => i.c.reajuste).length)],
      colunas: [coluna("Mês", 75, "data"), coluna("Data prevista", 80, "data"), coluna("Contrato", 75),
        coluna("Empreendimento", 130), coluna("Imóvel", 137), coluna("Inquilino", 188), unitario("Aluguel atual", 105)],
      linhas: itens.map(({ c, mes }) => linha(mes, c.reajuste, c.codigo, c.empreendimento,
        c.imovel, c.inquilino, c.aluguel)),
    };
  }
  const terminos = id === "contratos-vencimentos";
  const itens = locacoes.filter(c => terminos ? c.fim && c.fim >= janela.de && c.fim <= janela.ate : c.vigente)
    .sort((a, b) => ordenar(a.fim ?? "9999", b.fim ?? "9999") || ordenar(a.empreendimento ?? "", b.empreendimento ?? ""));
  return {
    filtros: "Contratos ativos na origem. O aluguel é o valor base contratual, sem encargos ou baixas.",
    resumo: [numero("Contratos", itens.length), dinheiro("Aluguéis informados", itens.reduce((s, c) => s + (c.aluguel ?? 0), 0)),
      numero("Sem valor informado", itens.filter(c => c.aluguel === null).length),
      ...(terminos ? [] : [numero("Sem data final", itens.filter(c => !c.fim).length)])],
    colunas: [coluna("Contrato", 72), coluna("Empreendimento", 138), coluna("Imóvel", 135),
      coluna("Inquilino", 192), coluna("Início", 74, "data"), coluna("Término", 74, "data"), coluna("Aluguel", 105, "dinheiro")],
    linhas: itens.map(c => linha(c.codigo, c.empreendimento, c.imovel, c.inquilino, c.inicio, c.fim, c.aluguel)),
  };
}

export async function relatorioCarteira(id: string, janela: JanelaFluxo): Promise<Relatorio> {
  const modelo = catalogoCarteira.find(m => m.id === id);
  if (!modelo) throw new Error("Relatório indisponível.");
  const hoje = hojeISO();
  const periodo = modelo.modo === "atual" ? "Posição em " + formatarDataCurta(hoje)
    : modelo.modo === "mensal" ? rotuloCompetencias(mesesEntre(janela.de.slice(0, 7), janela.ate.slice(0, 7)))
      : rotuloJanela(janela);
  let tabela: Tabela;
  if (modelo.grupo === "Temporada") tabela = await montarTemporada(id, janela);
  else {
    const dados = await lerCarteira(hoje);
    tabela = modelo.grupo === "Imóveis" ? imoveis(id, dados)
      : modelo.grupo === "Contratos" ? contratos(id, dados, janela) : pessoas(id, dados);
  }
  return {
    titulo: modelo.titulo, secao: modelo.grupo, periodo, ...tabela,
    emitidoEm: new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date()),
  };
}
