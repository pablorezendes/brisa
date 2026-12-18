import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { navegacaoAcesso, pode } from "@/lib/acesso/politica";
import { destinoDisponivel, novosDisponiveis } from "@/lib/interface/atalhos-operacao";
import { Card, PageHeader } from "@/components/ui";
import Link from "next/link";

export const metadata = { title: "Como funciona — Brisa" };

const consultas = [
  { href: "/cadastros", titulo: "Cadastros", descricao: "Escolha o tipo de cadastro e use Ver lista para encontrar um registro existente." },
  { href: "/executivo", titulo: "Executivo", descricao: "Escolha o mês ou período para acompanhar o saldo, as entradas, as saídas e os recebimentos." },
  { href: "/indicadores", titulo: "Indicadores", descricao: "Escolha o período e os gráficos que deseja apresentar aos sócios. Confira a seleção antes de abrir em tela cheia." },
  { href: "/recebimentos", titulo: "Contas a receber", descricao: "Busque pelo nome do cliente e confira o saldo de cada cobrança." },
  { href: "/financeiro/contas-a-pagar", titulo: "Contas a pagar", descricao: "Nas contas do Widesys, encontre o fornecedor e clique em Registrar pagamento. Para pagar parte, reduza o valor. Se já lançou a saída no caixa, marque essa opção para vinculá-la." },
  { href: "/caixa", titulo: "Entradas e saídas", descricao: "Confira os movimentos do caixa por data." },
  { href: "/contabilidade", titulo: "Contabilidade", descricao: "Selecione o CNPJ e a competência para conferir os lançamentos do financeiro e consultar os livros contábeis." },
  { href: "/financeiro/migracao-widesys", titulo: "Capturas do Widesys", descricao: "Veja quando os dados foram capturados e se há registros com inconsistências." },
  { href: "/carteira", titulo: "Minha carteira", descricao: "Consulte os cadastros e os títulos dos imóveis liberados para você." },
  { href: "/temporada", titulo: "Temporada", descricao: "Consulte limpezas, despesas e repasses de hospedagem." },
];

export default async function PaginaAjuda() {
  await exigirPaginaAcesso("/ajuda");
  const acesso = await acessoAtual();
  const navegacao = navegacaoAcesso(acesso);
  const novos = novosDisponiveis(navegacao, acesso.perfil);
  const cria = (href: string) => novos.some(acao => acao.href === href);
  const opcoes = consultas.filter(({ href }) =>
    destinoDisponivel(navegacao, acesso.perfil, href)
    && (href !== "/financeiro/migracao-widesys" || ["ADMINISTRADOR", "FINANCEIRO"].includes(acesso.perfil))
  );
  const baixa = cria("/recebimentos/novo") && pode(acesso, "caixa.editar")
    && destinoDisponivel(navegacao, acesso.perfil, "/unificacao");
  return (
    <div className="max-w-4xl">
      <PageHeader titulo="Como funciona" descricao="Escolha uma tarefa para abrir a tela correspondente." />
      {novos.length > 0 && <Card className="mb-5 p-5">
        <h2 className="text-base font-semibold">Como começar</h2>
        <p className="mt-1 text-sm text-tinta-suave">Use <strong>+ Novo</strong> no topo da tela. Antes de criar, procure o cadastro ou lançamento na lista para evitar repetições.</p>
        <ul className="mt-4 divide-y divide-contorno text-sm leading-relaxed text-tinta-suave">
          {novos.some(acao => acao.href.startsWith("/cadastros/")) && <li className="py-3">
            <Link href="/cadastros" className="font-semibold text-oliva-escura underline">Fazer um cadastro</Link>
            <p>Escolha o tipo e clique no botão de novo cadastro. Para uma locação, reúna primeiro o empreendimento, o imóvel e o inquilino.</p>
          </li>}
          {cria("/contratos/novo") && <li className="py-3">
            <Link href="/contratos/novo" className="font-semibold text-oliva-escura underline">Criar um contrato</Link>
            <p>Escolha o imóvel e o inquilino e preencha os dados da locação.</p>
          </li>}
          {baixa && <li className="py-3">
            <Link href="/recebimentos?situacao=aberto" prefetch={false} className="font-semibold text-oliva-escura underline">Dar baixa em uma cobrança</Link>
            <p>Em Contas a receber, localize o título em aberto e clique em <strong>Dar baixa</strong>. Informe o valor recebido, total ou parcial, e a data. Ao confirmar, o caixa é atualizado. Evite lançar essa entrada outra vez.</p>
          </li>}
          {cria("/recebimentos/novo") && <li className="py-3">
            <Link href="/recebimentos/novo" className="font-semibold text-oliva-escura underline">Criar uma conta a receber</Link>
            <p>Para uma cobrança nova, selecione um contrato existente e informe o valor e o vencimento.</p>
          </li>}
          {cria("/financeiro/contas-a-pagar/novo") && <li className="py-3">
            <Link href="/financeiro/contas-a-pagar/novo" className="font-semibold text-oliva-escura underline">Criar uma conta a pagar</Link>
            <p>Informe o fornecedor, a categoria e o valor da despesa. Escolha quem assume o custo.</p>
          </li>}
          {cria("/caixa/novo") && <li className="py-3">
            <Link href="/caixa/novo" className="font-semibold text-oliva-escura underline">Lançar uma entrada ou saída avulsa</Link>
            <p>Use o caixa para valores sem uma conta a pagar ou a receber vinculada.</p>
          </li>}
        </ul>
      </Card>}
      {!opcoes.length && !novos.length && <Card className="p-5 text-sm">Peça ao administrador para liberar as telas de que você precisa.</Card>}
      <section aria-label="Consultas disponíveis" className="grid gap-3 sm:grid-cols-2">
        {opcoes.map(consulta => (
          <Link key={consulta.href} href={consulta.href} prefetch={false} className="group">
            <Card className="h-full p-4">
              <h2 className="text-sm font-semibold group-hover:underline">{consulta.titulo}</h2>
              <p className="mt-1 text-sm leading-relaxed text-tinta-suave">{consulta.descricao}</p>
            </Card>
          </Link>
        ))}
      </section>
      {pode(acesso, "financeiro.ver") && <Card className="mt-5 p-5">
        <h2 className="text-base font-semibold">Como ler a situação de um título</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="font-semibold">Competência</dt><dd className="text-tinta-suave">Mês ao qual a cobrança ou despesa pertence.</dd></div>
          <div><dt className="font-semibold">Em aberto</dt><dd className="text-tinta-suave">Valor que ainda falta pagar ou receber.</dd></div>
          <div><dt className="font-semibold">Vencido</dt><dd className="text-tinta-suave">Título com saldo e vencimento anterior a hoje.</dd></div>
          <div><dt className="font-semibold">Inconsistência</dt><dd className="text-tinta-suave">Revise os dados do registro antes de considerar o valor nos totais.</dd></div>
        </dl>
      </Card>}
    </div>
  );
}
