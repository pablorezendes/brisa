import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { acessoAtual } from "@/lib/acesso/servidor";
import { pode } from "@/lib/acesso/politica";
import { consultarCarteira, csvCarteira, type TituloCarteira } from "@/lib/acesso/carteira";
import { prisma } from "@/lib/db";
import { formatarCompetencia } from "@/lib/dominio/normalizacao";
import type { Relatorio } from "@/lib/relatorios/tipos";

export const runtime = "nodejs";
const privado = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function financeiro(titulos: TituloCarteira[], mes: string): Relatorio {
  const total = (natureza: "RECEBER" | "PAGAR", campo: "pago" | "aberto") =>
    titulos.reduce((s, t) => s + (t.natureza === natureza ? t[campo] : 0), 0);
  return {
    secao: "Minha carteira", titulo: "Financeiro da carteira", periodo: formatarCompetencia(mes),
    filtros: "Mês inteiro · Somente títulos dos contratos liberados para você. Os saldos refletem as baixas até a emissão.",
    emitidoEm: new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date()),
    resumo: [
      { rotulo: "Recebido", valor: total("RECEBER", "pago") },
      { rotulo: "Falta receber", valor: total("RECEBER", "aberto") },
      { rotulo: "Pago", valor: total("PAGAR", "pago") },
      { rotulo: "Falta pagar", valor: total("PAGAR", "aberto") },
    ],
    colunas: [
      { titulo: "Origem", tipo: "texto", largura: 65 },
      { titulo: "Natureza", tipo: "texto", largura: 65 },
      { titulo: "Imóvel", tipo: "texto", largura: 115 },
      { titulo: "Cliente", tipo: "texto", largura: 130 },
      { titulo: "Competência", tipo: "data", largura: 75 },
      { titulo: "Vencimento", tipo: "data", largura: 70 },
      { titulo: "Devido", tipo: "dinheiro", largura: 90, subtotal: false },
      { titulo: "Pago", tipo: "dinheiro", largura: 90, subtotal: false },
      { titulo: "Em aberto", tipo: "dinheiro", largura: 90, subtotal: false },
    ],
    linhas: titulos.map(t => ({
      contabiliza: true,
      celulas: [t.origem, t.natureza === "PAGAR" ? "A pagar" : "A receber", t.imovel, t.cliente,
        t.competencia, t.vencimento, t.devido, t.pago, t.aberto],
    })),
  };
}

export async function GET(request: Request) {
  const acesso = await acessoAtual();
  if (!["carteira.ver", "financeiro.ver", "relatorios.exportar"].every(p => pode(acesso, p))) {
    return new Response("Acesso não autorizado.", { status: 403, headers: privado });
  }
  const params = new URL(request.url).searchParams;
  const mes = params.get("mes") ?? "";
  const formato = params.get("formato") ?? "csv";
  if (params.getAll("mes").length !== 1 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
    return new Response("Competência inválida.", { status: 400, headers: privado });
  }
  if (params.getAll("formato").length > 1 || (formato !== "csv" && formato !== "pdf" && formato !== "xlsx")) {
    return new Response("Escolha PDF, Excel ou CSV.", { status: 400, headers: privado });
  }
  // O escopo e a identificação dos clientes vêm da mesma consulta autorizada da tela.
  const { titulos } = await consultarCarteira(prisma, acesso, mes);
  const headers = { ...privado, "Content-Disposition": `attachment; filename="carteira-${mes}.${formato}"` };
  if (formato === "csv") {
    return new Response(csvCarteira(titulos), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  }
  const logo = await readFile(join(process.cwd(), "public", "tescod.png"));
  const rel = financeiro(titulos, mes);
  const pdf = formato === "pdf";
  const arquivo = pdf ? await (await import("@/lib/relatorios/pdf")).gerarPdf(rel, logo)
    : await (await import("@/lib/relatorios/excel")).gerarExcel(rel, logo);
  return new Response(new Uint8Array(arquivo), { headers: {
    ...headers, "Content-Type": pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  } });
}
