"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { acessoAtual } from "@/lib/acesso/servidor";
import { prisma } from "@/lib/db";
import { executarContabilidade } from "@/lib/contabilidade/servico";
import { ErroContabil } from "@/lib/contabilidade/dominio";

export async function salvarContabil(form:FormData):Promise<void> {
  const p=await acessoAtual();
  const consulta=new URLSearchParams();
  for(const chave of ["empresa","mes","aba"]){
    const campo=form.get(chave);
    if(typeof campo==="string" && campo.length<=64)consulta.set(chave,campo);
  }
  try {
    const r=await executarContabilidade(prisma,p.usuarioId,form);
    consulta.set("empresa",r.empresaId);
    consulta.set("mes",r.mes);
    const comando=form.get("comando");
    if(comando==="empresa")consulta.set("aba","distribuir");
    consulta.set("ok",comando==="reabrir"?"Competência reaberta.":r.detalhe);
  } catch (err) {
    consulta.set("erro",err instanceof ErroContabil?err.message:"Não foi possível concluir. Atualize a lista e confira se o registro já existe.");
    redirect("/contabilidade?"+consulta.toString());
  }
  revalidatePath("/contabilidade");
  redirect("/contabilidade?"+consulta.toString());
}
