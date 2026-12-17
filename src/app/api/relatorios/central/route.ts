import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { acessoAtual } from "@/lib/acesso/servidor";
import { pode } from "@/lib/acesso/politica";
import { ErroContabil } from "@/lib/contabilidade/dominio";
import { ErroOfx } from "@/lib/ofx/parser";
import { intervaloModelo, localizarModelo } from "@/lib/relatorios/catalogo";
import { AvisoRelatorio, gerarRelatorio, opcoes } from "@/lib/relatorios/central";
import { mesValido } from "@/lib/relatorios/fluxo";

export const runtime = "nodejs";
const headers = {"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff"};
const falha = (erro:string,status=400) => Response.json({erro},{status,headers});

export async function GET(request:Request) {
  const p = await acessoAtual();
  const q = new URL(request.url).searchParams;
  const formato = q.get("formato"), tipo = q.get("tipo") ?? "";
  const negado = () => falha("Relatório indisponível para seu acesso.",403);
  if (!pode(p,"relatorios.ver")) return negado();
  try {
    if (formato === "opcoes") {
      const mes = q.get("mes") ?? "";
      if (!mesValido(mes)) return falha("Confira o mês.");
      const lista = await opcoes(p,mes,tipo);
      return lista ? Response.json(lista,{headers}) : negado();
    }
    if (formato !== "pdf" && formato !== "xlsx" && formato !== "previa") return falha("Escolha prévia, PDF ou Excel.");
    const modelo = localizarModelo(p,tipo);
    const exportar = formato !== "previa";
    if (!modelo || (exportar && !pode(p,"relatorios.exportar"))) return negado();
    const janela = intervaloModelo(modelo,q);
    if (!janela) return falha("Confira as datas e a conta. Selecione até 60 meses ou um mês para os livros.");
    const rel = await gerarRelatorio(p,modelo,janela,q.get("empresa") ?? "",exportar);
    if (!exportar) return Response.json(rel,{headers});
    const logo = await readFile(join(process.cwd(),"public","tescod.png"));
    const pdf = formato === "pdf";
    const bytes = pdf ? await (await import("@/lib/relatorios/pdf")).gerarPdf(rel,logo)
      : await (await import("@/lib/relatorios/excel")).gerarExcel(rel,logo);
    const nome = ["brisa",tipo,janela.de,janela.ate!==janela.de && janela.ate].filter(Boolean).join("-");
    return new Response(new Uint8Array(bytes), {headers:{...headers,
      "Content-Type":pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":'attachment; filename="'+nome+'.'+formato+'"'}});
  } catch (err) {
    if (err instanceof ErroContabil) return falha("Confira a empresa e a competência liberadas para seu usuário.",403);
    if (err instanceof AvisoRelatorio || err instanceof ErroOfx) return falha(err.message,422);
    return falha("Não foi possível gerar o relatório. Confira os filtros e tente novamente.",500);
  }
}
