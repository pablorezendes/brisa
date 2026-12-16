import { exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { LIMITE_ANEXO_DESPESA, lerAnexoDespesa, listarAnexosDespesa, salvarAnexoDespesa } from "@/lib/despesas/anexos";

const privado = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
};
const origemNegada = () => Response.json({ erro: "Origem não autorizada." }, { status: 403, headers: privado });
const excedeuLimite = () => Response.json({ erro: "Envie um arquivo de até 5 MB." }, { status: 413, headers: privado });

function origemPermitida(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && !(site === "none" && request.method === "GET")) return false;
  const origem = request.headers.get("origin");
  if (!origem) return request.method === "GET";
  try {
    // No VPS, apenas a URL pública configurada estabelece a origem de confiança.
    const permitida = new URL(process.env.APP_PUBLIC_URL?.trim() || request.url);
    return ["https:", "http:"].includes(permitida.protocol) && permitida.origin === origem;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  const ator = await exigirPermissaoAcesso("despesas.ver", { global: true });
  if (!origemPermitida(request)) return origemNegada();
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (id) {
      const anexo = await lerAnexoDespesa(prisma, id, ator.usuarioId);
      return new Response(new Uint8Array(anexo.conteudo), { headers: {
        ...privado, "Content-Type": anexo.mimeType,
        "Content-Disposition": `attachment; filename="anexo"; filename*=UTF-8''${encodeURIComponent(anexo.nomeOriginal).replaceAll("'", "%27")}`,
        "Content-Security-Policy": "sandbox; default-src 'none'",
      } });
    }
    return Response.json({ anexos: await listarAnexosDespesa(prisma, url.searchParams.get("despesaId") ?? "", ator.usuarioId) }, { headers: privado });
  } catch {
    return Response.json({ erro: "Anexos indisponíveis. Confira seu acesso e a situação da despesa." }, { status: 404, headers: privado });
  }
}

export async function POST(request: Request) {
  const ator = await exigirPermissaoAcesso("despesas.editar", { global: true });
  // Route handlers não recebem a proteção de Origin das Server Actions.
  if (!origemPermitida(request)) return origemNegada();
  const limite = LIMITE_ANEXO_DESPESA + 64 * 1024;
  if (Number(request.headers.get("content-length")) > limite) return excedeuLimite();
  const tipo = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(tipo)) {
    return Response.json({ erro: "Selecione um PDF, JPEG ou PNG." }, { status: 415, headers: privado });
  }
  try {
    // Limite real mesmo quando Content-Length falta ou é incorreto.
    const leitor = request.body?.getReader();
    if (!leitor) throw new Error("Selecione um arquivo.");
    const partes: Uint8Array[] = [];
    let tamanho = 0;
    while (true) {
      const { done, value } = await leitor.read();
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > limite) { await leitor.cancel(); return excedeuLimite(); }
      if (value.byteLength) partes.push(value);
    }
    const corpo = Buffer.concat(partes);
    const form = await new Response(corpo, { headers: { "Content-Type": tipo } }).formData();
    const arquivo = form.get("arquivo");
    const despesaId = form.get("despesaId");
    if (!(arquivo instanceof File) || typeof despesaId !== "string" || !despesaId.trim() || despesaId.length > 100 ||
        Array.from(form.keys()).length !== 2) throw new Error("Selecione um PDF, JPEG ou PNG.");
    if (arquivo.size > LIMITE_ANEXO_DESPESA) return excedeuLimite();
    const anexo = await salvarAnexoDespesa(prisma, despesaId, ator.usuarioId, {
      nome: arquivo.name, mimeType: arquivo.type, conteudo: new Uint8Array(await arquivo.arrayBuffer()),
    });
    return Response.json({ anexo }, { headers: privado });
  } catch (erro) {
    const mensagens = ["Envie um arquivo de até 5 MB.", "Formato inválido. Use PDF, JPEG ou PNG.", "Informe o nome do arquivo.", "Selecione um arquivo.", "Selecione um PDF, JPEG ou PNG.", "Esta despesa já possui 10 anexos."];
    const mensagem = erro instanceof Error && mensagens.includes(erro.message) ? erro.message : "Não foi possível anexar. Confira seu acesso e a situação da despesa.";
    return Response.json({ erro: mensagem }, { status: 400, headers: privado });
  }
}
