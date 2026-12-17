import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { perfilAtual, perfilPodeVerComissoes } from "@/lib/autorizacao";
import { hojeISO } from "@/lib/dominio/periodo";

export async function GET(request: Request) {
  await exigirPermissaoAcesso("relatorios.exportar", { global: true });
  const tipo = new URL(request.url).searchParams.get("tipo");
  const headers = { "Cache-Control": "no-store" };
  if (tipo !== "comissao" && tipo !== "resultado") {
    return Response.json({ erro: "Parâmetro tipo deve ser 'comissao' ou 'resultado'." }, { status: 400, headers });
  }
  if (tipo === "comissao" && !perfilPodeVerComissoes(await perfilAtual())) {
    return new Response(null, { status: 404, headers });
  }
  const q = new URL(request.url).searchParams;
  const ano = q.get("ano");
  if (ano && (!/^(19\d{2}|20\d{2}|2100)$/.test(ano) || q.has("mes") || q.has("de") || q.has("ate"))) {
    return Response.json({erro:"Escolha apenas um período."},{status:400,headers});
  }
  if (ano) {
    q.set("de",ano+"-01-01");
    q.set("ate",ano+"-12-31");
  } else if (!q.has("de") && !q.has("ate") && !q.has("mes")) {
    q.set("mes",hojeISO().slice(0,7));
  }
  q.set("tipo", tipo === "resultado" ? "resultado-mensal" : "comissoes");
  if (!q.has("formato")) q.set("formato","xlsx");
  return new Response(null,{status:307,headers:{...headers,Location:"/api/relatorios/central?"+q}});
}
