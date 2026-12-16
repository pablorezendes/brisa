import { exigirPaginaAcesso, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { redirect } from "next/navigation";
export const metadata = { title: "Cadastros — Brisa" };
export const dynamic = "force-dynamic";
export default async function Pagina() {
  await exigirPaginaAcesso("/unificacao");
  await exigirPermissaoAcesso("cadastros.sensiveis", { global: true });
  redirect("/cadastros/base-unificada");
}
