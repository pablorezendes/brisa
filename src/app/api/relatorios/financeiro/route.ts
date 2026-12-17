import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { acessoAtual } from "@/lib/acesso/servidor";
import { pode } from "@/lib/acesso/politica";
import { dataValida } from "@/lib/dominio/periodo";
import { janelaFluxo, mesValido } from "@/lib/relatorios/fluxo";
import { podeVerFluxo, consultarFluxo } from "@/lib/relatorios/consulta-fluxo";
import { consultarContas, podeExportarContas } from "@/lib/relatorios/contas";
import { montarContas, montarFluxo } from "@/lib/relatorios/montar";
import type { Relatorio } from "@/lib/relatorios/tipos";

export const runtime = "nodejs";
const privado = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
function falha(erro: string, status = 400) {
  return Response.json({ erro }, { status, headers: privado });
}

export async function GET(request: Request) {
  const acesso = await acessoAtual();
  const p = new URL(request.url).searchParams;
  const tipo = p.get("tipo"), formato = p.get("formato");
  if (formato !== "pdf" && formato !== "xlsx") return falha("Escolha PDF ou Excel.");
  const proibido = () => falha("Seu acesso não permite exportar este relatório.", 403);
  if (!pode(acesso, "relatorios.exportar")) return proibido();
  let rel: Relatorio;
  let nome: string;
  if (tipo === "fluxo") {
    if (!podeVerFluxo(acesso)) return proibido();
    const dias = janelaFluxo(p);
    if (!dias) return falha("Confira as datas do relatório.");
    const fluxo = await consultarFluxo(dias);
    if (!fluxo) return falha("Escolha uma conta disponível.");
    rel = montarFluxo(fluxo);
    nome = "fluxo-" + dias.de + "-a-" + dias.ate;
  } else if (tipo === "pagar" || tipo === "receber") {
    if (!podeExportarContas(acesso)) return proibido();
    const meses = [...new Set(p.getAll("mes"))].sort();
    if (!meses.length && p.get("todas") !== "1") return falha("Selecione uma competência ou todas.");
    if (meses.length > 120 || meses.some(m => !mesValido(m))) return falha("Selecione até 120 competências por vez.");
    const de = p.get("de"), ate = p.get("ate");
    if ((de && !dataValida(de)) || (ate && !dataValida(ate)) || (de && ate && de > ate)
      || (p.get("q")?.length ?? 0) > 120 || (p.get("papel")?.length ?? 0) > 64
      || !["", "ATIVO", "QUARENTENA", "AUSENTE"].includes(p.get("estado") ?? "")
      || !["", "aberto", "quitado"].includes(p.get("situacao") ?? "")) return falha("Revise os filtros das contas.");
    const dominio = tipo === "pagar" ? "PAGAR" : "RECEBER";
    const linhas = await consultarContas(dominio, meses, p);
    if (!linhas.length) return falha("Nenhuma conta encontrada. Confira as competências e os filtros da tela.", 422);
    rel = montarContas(dominio, linhas, meses, p);
    nome = "contas-a-" + tipo + (meses.length ? "-" + meses[0] + (meses.length > 1 ? "-a-" + meses.at(-1) : "") : "");
  } else return falha("Relatório inválido.");

  const logo = await readFile(join(process.cwd(), "public", "tescod.png"));
  const pdf = formato === "pdf";
  const arquivo = pdf ? await (await import("@/lib/relatorios/pdf")).gerarPdf(rel, logo)
    : await (await import("@/lib/relatorios/excel")).gerarExcel(rel, logo);
  return new Response(new Uint8Array(arquivo), { headers: {
    ...privado,
    "Content-Type": pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": 'attachment; filename="brisa-' + nome + '.' + formato + '"',
  } });
}
