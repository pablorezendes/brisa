import Link from "next/link";
import { IconeMenu, type IconeMenuNome } from "@/components/icones-menu";
import { Badge, Card } from "@/components/ui";

export type SecaoCadastro =
  | "inicio"
  | "base-unificada"
  | "pessoas"
  | "fornecedores"
  | "imoveis-legado"
  | "empreendimentos"
  | "unidades"
  | "locatarios";

export function NavegacaoCadastros({ atual }: { atual: SecaoCadastro }) {
  return atual === "inicio" ? null : (
    <Link href="/cadastros" className="inline-flex items-center gap-2 py-1 text-sm font-medium text-[#226452] hover:underline lg:hidden">
      ← Cadastros
    </Link>
  );
}

export function AvisosCadastro({ ok, erro }: { ok?: string; erro?: string }) {
  return (
    <>
      {erro ? (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-erro/25 bg-erro/5 px-4 py-3 text-[13px] font-medium text-erro"
        >
          {erro}
        </div>
      ) : null}
      {ok ? (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 rounded-lg border border-oliva/25 bg-oliva/5 px-4 py-3 text-[13px] font-medium text-oliva-escura"
        >
          {ok}
        </div>
      ) : null}
    </>
  );
}

export function StatusCadastro({ ativo }: { ativo: boolean }) {
  return ativo ? <Badge cor="verde">Ativo</Badge> : <Badge cor="slate">Inativo</Badge>;
}

export function EstadoVazio({
  titulo,
  texto,
  icone = "inicio",
}: {
  titulo: string;
  texto: string;
  icone?: IconeMenuNome;
}) {
  return (
    <div className="px-5 py-12 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#eef2f2] text-tinta-suave">
        <IconeMenu nome={icone} tamanho={19} />
      </div>
      <h2 className="mt-3 text-sm font-bold text-tinta">{titulo}</h2>
      <p className="mx-auto mt-1 max-w-md text-[12px] leading-relaxed text-tinta-suave">
        {texto}
      </p>
    </div>
  );
}

export function PaginacaoCadastros({
  base,
  pagina,
  total,
  porPagina,
  parametros = {},
}: {
  base: string;
  pagina: number;
  total: number;
  porPagina: number;
  parametros?: Record<string, string | undefined>;
}) {
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  if (totalPaginas <= 1) return null;

  function href(destino: number) {
    const query = new URLSearchParams();
    for (const [chave, valor] of Object.entries(parametros)) {
      if (valor && valor !== "todos") query.set(chave, valor);
    }
    if (destino > 1) query.set("pagina", String(destino));
    const texto = query.toString();
    return texto ? `${base}?${texto}` : base;
  }

  const inicio = (pagina - 1) * porPagina + 1;
  const fim = Math.min(total, pagina * porPagina);
  return (
    <nav
      aria-label="Paginação da lista"
      className="flex flex-col gap-2 border-t border-contorno px-4 py-3 text-[11px] sm:flex-row sm:items-center sm:justify-between"
    >
      <span className="text-tinta-suave">
        Mostrando {inicio}–{fim} de {total}
      </span>
      <div className="flex items-center gap-2">
        {pagina > 1 ? (
          <Link href={href(pagina - 1)} className="font-bold text-oliva-escura hover:underline">
            ← Anterior
          </Link>
        ) : (
          <span className="text-tinta-suave/50">← Anterior</span>
        )}
        <span className="font-mono tabular-nums text-tinta-suave">
          {pagina}/{totalPaginas}
        </span>
        {pagina < totalPaginas ? (
          <Link href={href(pagina + 1)} className="font-bold text-oliva-escura hover:underline">
            Próxima →
          </Link>
        ) : (
          <span className="text-tinta-suave/50">Próxima →</span>
        )}
      </div>
    </nav>
  );
}

export function CartaoModulo({
  href,
  icone,
  titulo,
  descricao,
  total,
  detalhe,
}: {
  href: string;
  icone: Extract<
    IconeMenuNome,
    "pessoas" | "imoveis-legado" | "empreendimentos" | "unidades" | "locatarios"
  >;
  titulo: string;
  descricao: string;
  total: number;
  detalhe: string;
}) {
  return (
    <Link href={href} className="group block focus-visible:outline-none">
      <Card className="h-full p-5 transition-all group-hover:-translate-y-0.5 group-hover:border-[#aebabc] group-hover:shadow-[0_8px_24px_rgba(16,35,38,0.07)] group-focus-visible:ring-2 group-focus-visible:ring-oliva/25">
        <div className="flex items-start justify-between gap-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e8f1ee] text-oliva-escura">
            <IconeMenu nome={icone} tamanho={19} />
          </span>
          <span className="numero-card numero-card--medio max-w-[70%] text-right font-mono font-bold tabular-nums text-tinta">
            {total}
          </span>
        </div>
        <h2 className="mt-4 text-base font-bold tracking-tight text-tinta group-hover:text-oliva-escura">
          {titulo}
        </h2>
        <p className="mt-1 text-[12px] leading-relaxed text-tinta-suave">{descricao}</p>
        <div className="mt-4 flex items-center justify-between border-t border-contorno/70 pt-3 text-[11px]">
          <span className="text-tinta-suave">{detalhe}</span>
          <span className="font-bold text-oliva-escura">Abrir →</span>
        </div>
      </Card>
    </Link>
  );
}
