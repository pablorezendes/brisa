import Link from "next/link";
import { btnSecundario, Card, Dinheiro, Kpi, Sigilo } from "@/components/ui";
import type { Tabela } from "@/lib/contabilidade/livros";
import { formatarDataCurta } from "@/lib/dominio/periodo";

const porPagina = 50;
type Props = { tabela: Tabela; pagina: number; hrefPagina: (n: number) => string };

function celula(valor: string | number | null, tipo: Tabela["colunas"][number]["tipo"]) {
  if (valor === null || valor === "") return <span className="text-tinta-suave">—</span>;
  if (typeof valor === "number") return <Sigilo><Dinheiro centavos={valor} destaque={tipo === "saldo"} /></Sigilo>;
  if (tipo === "data") return <time className="whitespace-nowrap tabular-nums" dateTime={valor}>{formatarDataCurta(valor)}</time>;
  return valor;
}

export function LivroContabil({ tabela, pagina, hrefPagina }: Props) {
  const total = tabela.linhas.length;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const atual = Math.min(paginas, Math.max(1, Math.trunc(pagina) || 1));
  const inicio = (atual - 1) * porPagina;
  const linhas = tabela.linhas.slice(inicio, inicio + porPagina);
  const navegacao = paginas > 1 && (
    <nav className="flex flex-wrap items-center justify-center gap-2 text-xs tabular-nums" aria-label="Páginas do livro">
      {atual > 1 && <Link className={btnSecundario} href={hrefPagina(atual - 1)} prefetch={false}>Anterior</Link>}
      <span>Página {atual} de {paginas}</span>
      {atual < paginas && <Link className={btnSecundario} href={hrefPagina(atual + 1)} prefetch={false}>Próxima</Link>}
    </nav>
  );

  return (
    <section id="livro-contabil" aria-label={tabela.titulo} className="min-w-0 scroll-mt-20 space-y-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
        {tabela.resumo.map(({ rotulo, valor }) => <Kpi key={rotulo} rotulo={rotulo} valor={<Dinheiro centavos={valor} destaque />} />)}
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-contorno p-4">
          <div className="min-w-0 flex-[1_1_20rem] text-xs leading-relaxed text-tinta-suave">
            {total > 0 && <p className="mb-1 font-semibold tabular-nums text-tinta">
              {total === 1 ? "1 registro" : `Registros ${inicio + 1} a ${inicio + linhas.length} de ${total}`}
            </p>}
            <p className="[overflow-wrap:anywhere]">{tabela.filtros}</p>
          </div>
          {navegacao}
        </div>
        {!total ? <p className="p-5 text-sm text-tinta-suave">Nenhum registro nesta competência para a seleção atual.</p> : (
          <div className="@container/livro overflow-x-auto" role="region" aria-label={tabela.titulo} tabIndex={0}>
            <table className="w-full text-left text-[13px] @max-4xl/livro:block">
              <caption className="sr-only">{tabela.titulo}</caption>
              <thead className="bg-slate-50 text-[10px] font-bold tracking-wider text-tinta-suave uppercase @max-4xl/livro:sr-only">
                <tr>{tabela.colunas.map(c => (
                  <th key={c.titulo} scope="col" className={`px-3 py-3 ${c.tipo === "dinheiro" || c.tipo === "saldo" ? "text-right" : ""}`}>
                    {c.titulo}
                  </th>
                ))}</tr>
              </thead>
              <tbody className="@max-4xl/livro:block">
                {linhas.map((l, i) => (
                  <tr key={inicio + i} className="border-b border-contorno/70 align-top last:border-0 even:bg-slate-50/50 hover:bg-emerald-50/50 @max-4xl/livro:grid @max-4xl/livro:grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] @max-4xl/livro:gap-3 @max-4xl/livro:p-4">
                    {tabela.colunas.map((c, j) => {
                      const numerico = c.tipo === "dinheiro" || c.tipo === "saldo";
                      return (
                        <td key={c.titulo} className={`min-w-0 px-3 py-3 first:font-semibold @max-4xl/livro:p-0 ${numerico
                          ? "text-right whitespace-nowrap @max-4xl/livro:text-left" : "[overflow-wrap:anywhere]"}`}>
                          <span aria-hidden="true" className="mb-1 hidden text-[10px] font-bold tracking-wider text-tinta-suave uppercase @max-4xl/livro:block">
                            {c.titulo}
                          </span>
                          {celula(l.celulas[j], c.tipo)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {navegacao && <div className="border-t border-contorno p-3">{navegacao}</div>}
      </Card>
    </section>
  );
}
