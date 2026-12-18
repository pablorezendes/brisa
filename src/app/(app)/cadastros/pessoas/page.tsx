import { acessoAtual, exigirPaginaAcesso, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import Link from "next/link";
import { ExcluirRegistroLink } from "@/components/excluir-registro-link";
import { pode } from "@/lib/acesso/politica";
import { FormularioPessoa } from "./formulario";
import { Badge, Card, PageHeader, Sigilo, btnPrimario, btnSecundario, inputBase } from "@/components/ui";
import { listarPessoasCadastro } from "@/lib/consultas/cadastros-widesys";
import { EstadoVazio, NavegacaoCadastros, PaginacaoCadastros } from "../_components";

export const metadata = { title: "Pessoas e empresas — Cadastros — Brisa" };

const FILTROS_PAPEL = [
  { valor: "todos", rotulo: "Todos os tipos" },
  { valor: "INTERESSADOS", rotulo: "Interessados" },
  { valor: "PROPRIETARIOS", rotulo: "Proprietários e beneficiários" },
  { valor: "INQUILINO", rotulo: "Inquilinos do Widesys" },
  { valor: "COMPRADOR", rotulo: "Compradores" },
  { valor: "FIADORES", rotulo: "Fiadores e avalistas" },
  { valor: "CORRETORES", rotulo: "Corretores e funcionários" },
  { valor: "FORNECEDOR", rotulo: "Fornecedores" },
] as const;

type PapelFiltro = (typeof FILTROS_PAPEL)[number]["valor"];

const ROTULOS_PAPEL: Record<string, string> = {
  AVALISTA: "Avalista",
  BENEFICIARIO: "Beneficiário",
  COMPRADOR: "Comprador",
  CORRETOR: "Corretor",
  FIADOR: "Fiador",
  FORNECEDOR: "Fornecedor",
  FUNCIONARIO: "Funcionário",
  INQUILINO: "Inquilino",
  INTERESSADO: "Interessado",
  PRECADASTRO: "Interessado",
  PROPRIETARIO: "Proprietário",
};

function primeiro(valor: string | string[] | undefined) {
  return Array.isArray(valor) ? valor[0] : valor;
}

function paginaValida(valor: string | undefined) {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero > 0 ? numero : 1;
}

function papelValido(valor: string | undefined): PapelFiltro {
  return FILTROS_PAPEL.some((opcao) => opcao.valor === valor)
    ? (valor as PapelFiltro)
    : "todos";
}

function rotuloPapel(papel: string) {
  return ROTULOS_PAPEL[papel] ?? papel.replaceAll("_", " ").toLocaleLowerCase("pt-BR");
}

export default async function PaginaPessoas({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await exigirPaginaAcesso("/cadastros/pessoas");
  const acesso = await acessoAtual();
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  const sp = await searchParams;
  const podeEditar = pode(acesso, "cadastros.editar");
  const q = (primeiro(sp.q) ?? "").trim().slice(0, 100);
  const papel = papelValido(primeiro(sp.papel));
  const pagina = paginaValida(primeiro(sp.pagina));
  const resultado = await listarPessoasCadastro({
    q: q || undefined,
    papel: papel === "todos" ? undefined : papel,
    pagina,
  });

  const parametros = new URLSearchParams();
  if (q) parametros.set("q", q);
  if (papel !== "todos") parametros.set("papel", papel);
  if (resultado.pagina > 1) parametros.set("pagina", String(resultado.pagina));
  const lista = "/cadastros/pessoas";
  const retorno = parametros.size ? lista + "?" + parametros : lista;
  parametros.set("novo", "1");

  return (
    <div>
      <PageHeader
        titulo="Pessoas e empresas"
        descricao="Busque por nome, documento ou contato. Para os dados de locação ou de pagamento, use Inquilinos ou Fornecedores."
        acoes={<>
          {acesso.perfil === "ADMINISTRADOR" && <Link href="/cadastros/pessoas/atualizacao" className={btnSecundario}>Atualização cadastral</Link>}
          <Link href="/cadastros/locatarios" className={btnSecundario}>Inquilinos</Link>
          <Link href="/cadastros/fornecedores" className={btnSecundario}>Fornecedores</Link>
          {podeEditar && <Link href={lista + "?" + parametros} scroll={false} aria-haspopup="dialog" className={btnPrimario}>+ Nova pessoa ou empresa</Link>}
        </>}
      />
      <NavegacaoCadastros atual="pessoas" />
      {podeEditar && primeiro(sp.novo) === "1" && <FormularioPessoa retorno={retorno} />}

      <Card className="overflow-hidden">
        <form method="get" action={lista} className="grid gap-3 border-b border-contorno p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)_auto]">
          <label className="min-w-0 text-xs font-semibold text-tinta">
            Buscar pessoa ou empresa
            <input type="search" name="q" defaultValue={q} maxLength={100} placeholder="Nome, CPF, CNPJ, cidade ou contato" className={inputBase + " mt-1.5 block w-full"} />
          </label>
          <label className="min-w-0 text-xs font-semibold text-tinta">
            Tipo de cadastro
            <select name="papel" defaultValue={papel} className={inputBase + " mt-1.5 block w-full"}>
              {FILTROS_PAPEL.map(opcao => <option key={opcao.valor} value={opcao.valor}>{opcao.rotulo}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <button type="submit" className={btnSecundario}>Buscar</button>
            {q || papel !== "todos" ? <Link href={lista} className={btnSecundario}>Limpar</Link> : null}
          </div>
        </form>
        <p className="px-4 py-3 text-xs text-tinta-suave">{resultado.total} cadastro(s) encontrado(s)</p>
        {resultado.itens.length === 0 ? (
          <EstadoVazio
            icone="pessoas"
            titulo="Nenhum cadastro encontrado"
            texto="Revise a busca ou escolha outro tipo de cadastro."
          />
        ) : (
          <>
            <div className="grid gap-3 p-3 md:hidden">
              {resultado.itens.map((item) => {
                return (
                  <article key={item.id} className="rounded-xl border border-contorno bg-carta p-4 shadow-[0_1px_2px_rgba(16,35,38,0.03)]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link href={`/cadastros/pessoas/${item.id}`} className="font-bold text-tinta hover:text-oliva-escura hover:underline">
                          {item.nome}
                        </Link>
                        {item.nomeFantasia && item.nomeFantasia !== item.nome ? (
                          <div className="mt-0.5 truncate text-[10px] text-tinta-suave">{item.nomeFantasia}</div>
                        ) : null}
                        <div className="mt-1 font-mono text-[10px] text-tinta-suave">
                          <Sigilo>{item.cpfCnpjMascarado ?? "Documento não informado"}</Sigilo>
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {item.papeis.map((itemPapel) => <Badge key={itemPapel}>{rotuloPapel(itemPapel)}</Badge>)}
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-contorno/70 pt-3 text-[11px]">
                      <div>
                        <dt className="text-tinta-suave">Localidade</dt>
                        <dd className="mt-0.5 font-semibold text-tinta">{[item.cidade, item.uf].filter(Boolean).join(" · ") || "Não informada"}</dd>
                      </div>
                      <div>
                        <dt className="text-tinta-suave">Contato principal</dt>
                        <dd className="mt-0.5 truncate font-semibold text-tinta"><Sigilo>{item.emailPrincipal ?? item.telefonePrincipal ?? "Não informado"}</Sigilo></dd>
                      </div>
                    </dl>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-contorno/70 pt-3">
                      <Badge cor={item.origem === "WIDESYS" ? "azul" : "verde"}>{item.origem === "WIDESYS" ? "Widesys" : "Brisa"}</Badge>
                      <Link href={`/cadastros/pessoas/${item.id}`} className="text-[11px] font-bold text-oliva-escura hover:underline">Ver cadastro →</Link>
                      <ExcluirRegistroLink tipo="PESSOA" origemId={item.id} />
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="hidden tabela-scroll overflow-x-auto md:block" role="region" aria-label="Tabela com rolagem horizontal" tabIndex={0}>
              <table className="tabela tabela--acoes">
                <caption className="sr-only">Pessoas e empresas cadastradas</caption>
                <thead>
                  <tr>
                    <th>Pessoa ou empresa</th>
                    <th>Tipo de cadastro</th>
                    <th>Localidade</th>
                    <th>Contato principal</th>
                    <th>Origem</th>
                    <th><span className="sr-only">Ações</span></th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.itens.map((item) => {
                    return (
                      <tr key={item.id}>
                        <td>
                          <Link href={`/cadastros/pessoas/${item.id}`} className="font-semibold text-tinta hover:text-oliva-escura hover:underline">
                            {item.nome}
                          </Link>
                          {item.nomeFantasia && item.nomeFantasia !== item.nome ? (
                            <div className="mt-0.5 max-w-72 truncate text-[10px] text-tinta-suave">{item.nomeFantasia}</div>
                          ) : null}
                          <div className="mt-0.5 font-mono text-[10px] text-tinta-suave">
                            <Sigilo>{item.cpfCnpjMascarado ?? "Documento não informado"}</Sigilo>
                          </div>
                        </td>
                        <td>
                          <div className="flex max-w-72 flex-wrap gap-1">
                            {item.papeis.map((itemPapel) => <Badge key={itemPapel}>{rotuloPapel(itemPapel)}</Badge>)}
                          </div>
                        </td>
                        <td>{[item.cidade, item.uf].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="max-w-64 truncate"><Sigilo>{item.emailPrincipal ?? item.telefonePrincipal ?? "—"}</Sigilo></td>
                        <td><Badge cor={item.origem === "WIDESYS" ? "azul" : "verde"}>{item.origem === "WIDESYS" ? "Widesys" : "Brisa"}</Badge></td>
                        <td className="text-right">
                          <Link href={`/cadastros/pessoas/${item.id}`} className="text-[11px] font-bold text-oliva-escura hover:underline">Detalhes →</Link>
                          <ExcluirRegistroLink tipo="PESSOA" origemId={item.id} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        <PaginacaoCadastros
          base="/cadastros/pessoas"
          pagina={resultado.pagina}
          total={resultado.total}
          porPagina={resultado.porPagina}
          parametros={{ q: q || undefined, papel: papel === "todos" ? undefined : papel }}
        />
      </Card>

    </div>
  );
}
