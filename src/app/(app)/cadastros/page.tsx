import Link from "next/link";
import { exigirPaginaAcesso, acessoAtual } from "@/lib/acesso/servidor";
import { pode, podeAbrirRota } from "@/lib/acesso/politica";
import { podeExibirAcao } from "@/components/acao-autorizada";
import { IconeMenu, type IconeMenuNome } from "@/components/icones-menu";
import { Card, PageHeader, btnPrimario, btnSecundario } from "@/components/ui";

export const metadata = { title: "Cadastros — Brisa" };

export default async function PaginaCadastros() {
  await exigirPaginaAcesso("/cadastros");
  const acesso = await acessoAtual();
  const editar = pode(acesso, "cadastros.editar");
  const sensiveis = pode(acesso, "cadastros.sensiveis");
  const tipos: {
    icone: IconeMenuNome;
    titulo: string;
    descricao: string;
    criar: string;
    lista: string;
    permitido: boolean;
  }[] = [
    { icone: "pessoas", titulo: "Pessoas e empresas", descricao: "Proprietários, fiadores, beneficiários e outros contatos.", criar: "Nova pessoa ou empresa", lista: "/cadastros/pessoas", permitido: editar && sensiveis },
    { icone: "locatarios", titulo: "Inquilinos", descricao: "Quem aluga o imóvel e recebe as cobranças.", criar: "Novo inquilino", lista: "/cadastros/locatarios", permitido: editar && sensiveis },
    { icone: "notas-fiscais", titulo: "Fornecedores", descricao: "Prestadores e empresas para selecionar em Contas a pagar.", criar: "Novo fornecedor", lista: "/cadastros/fornecedores", permitido: editar && sensiveis },
    { icone: "empreendimentos", titulo: "Empreendimentos", descricao: "Prédio, condomínio ou grupo onde ficam os imóveis.", criar: "Novo empreendimento", lista: "/cadastros/empreendimentos", permitido: editar },
    { icone: "unidades", titulo: "Imóveis", descricao: "Apartamento, casa, sala ou loja de um empreendimento.", criar: "Novo imóvel", lista: "/cadastros/unidades", permitido: editar },
    { icone: "contratos", titulo: "Contratos", descricao: "Vínculo entre imóvel e inquilino, com datas e valores do aluguel.", criar: "Novo contrato", lista: "/contratos", permitido: pode(acesso, "contratos.editar") && sensiveis },
  ];
  const visiveis = tipos.filter(tipo => podeAbrirRota(acesso, tipo.lista));
  return (
    <div>
      <PageHeader
        titulo="Cadastros"
        descricao={visiveis.some(tipo => tipo.permitido)
          ? "Escolha o que deseja cadastrar. Para editar um registro existente, abra a lista correspondente."
          : "Escolha uma lista para consultar os cadastros disponíveis."}
        acoes={podeExibirAcao(acesso, { permissao: "governanca.editar", perfis: ["ADMINISTRADOR"] }) && (
          <Link href="/cadastros/governanca?modo=lixeira" className={btnSecundario}>Lixeira</Link>
        )}
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visiveis.map(({ icone, titulo, descricao, lista, permitido, criar }) => (
          <Card key={lista} className="flex min-w-0 flex-col p-5">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-oliva/10 text-oliva-escura">
                <IconeMenu nome={icone} tamanho={21} />
              </span>
              <h2 className="text-base font-bold text-tinta">{titulo}</h2>
            </div>
            <p className="mb-5 mt-3 text-sm leading-relaxed text-tinta-suave">{descricao}</p>
            <div className="mt-auto flex flex-wrap items-stretch gap-2 xl:flex-col 2xl:flex-row">
              {permitido && <Link href={lista === "/contratos" ? "/contratos/novo" : lista + "?novo=1"} className={`${btnPrimario} justify-center`}>+ {criar}</Link>}
              <Link href={lista} aria-label={"Ver lista de " + titulo.toLowerCase()} className={`${btnSecundario} justify-center`}>Ver lista</Link>
            </div>
          </Card>
        ))}
      </div>
      {editar && sensiveis && podeAbrirRota(acesso, "/contratos") && pode(acesso, "contratos.editar") && (
        <p className="mt-5 text-sm leading-relaxed text-tinta-suave">
          <strong className="text-tinta">Primeira locação?</strong> Cadastre o empreendimento, o imóvel e o inquilino. Depois, crie o contrato. Se algum deles já existe, use o cadastro disponível.
        </p>
      )}
    </div>
  );
}
