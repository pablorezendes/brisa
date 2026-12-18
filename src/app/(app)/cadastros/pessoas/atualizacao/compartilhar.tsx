import { prisma } from "@/lib/db";
import { btnSecundario } from "@/components/ui";
import { hash } from "@/lib/atualizacao-cadastral/convites";
import { contatosConvite } from "@/lib/atualizacao-cadastral/compartilhar";
import { canaisConvite, mensagemConvite, verificarContato } from "@/lib/atualizacao-cadastral/envio";
import { CopiarLink, Operacao } from "./controles";

export async function Compartilhar({pessoa, id, link}: { pessoa:string; id:string; link:string }) {
  const [destino, canais, tentativas] = await Promise.all([
    contatosConvite(prisma,pessoa), canaisConvite(),
    prisma.envioConviteCadastro.findMany({where:{conviteId:id},select:{estado:true,canal:true}}),
  ]);
  const publico = link.startsWith("https://brisa.tescod.com/");
  const texto = publico ? encodeURIComponent(mensagemConvite(link)) : "";
  const opcoes = [
    {canal:"WHATSAPP", nome:"WhatsApp", para:destino.whatsapp, api:canais.whatsapp,
      href:"https://wa.me/"+destino.whatsapp+"?text="+texto},
    {canal:"EMAIL", nome:"E-mail", para:destino.email, api:canais.email,
      href:"mailto:"+encodeURIComponent(destino.email).replace("%40","@")+"?subject="+encodeURIComponent("Brisa · Atualização cadastral para a nota fiscal")+"&body="+texto},
  ] as const;
  return <div className="space-y-4">
    <div>
      <h3 className="text-base font-bold">Enviar o formulário</h3>
      <p className="mt-1 text-sm text-tinta-suave">Ao abrir o aplicativo, confira o destinatário e envie a mensagem pronta. Use apenas um contato autorizado pelo cliente.</p>
    </div>
    {publico ? <div className="grid gap-3 xl:grid-cols-2">
      {await Promise.all(opcoes.map(async ({canal,nome,para,api,href}) => {
        const contato = para ? await verificarContato(canal,para,destino.pessoaChave).catch(() => "BLOQUEADO") : "AUSENTE";
        const tentativa = tentativas.find(t => t.canal === canal);
        const bloqueado = contato === "BLOQUEADO";
        return <div key={canal} className="space-y-3 rounded-xl border border-contorno p-4">
          <div>
            <h4 className="text-sm font-bold">{nome}</h4>
            <p className="mt-1 text-xs text-tinta-suave wrap-anywhere">{para || "Selecione o destinatário no aplicativo."}</p>
          </div>
          {tentativa && <p className="text-xs font-semibold" role="status">{tentativa.estado === "ACEITO"
            ? "Envio aceito pelo provedor. Aguarde a resposta do cliente."
            : tentativa.estado === "FALHA" ? "Falha no envio pelo Brisa. Confira o contato."
            : "Envio sem confirmação. Consulte o provedor antes de repetir."}</p>}
          {bloqueado ? <p className="text-xs text-amber-800">Confira a autorização e o titular deste contato na central de comunicações.</p> :
            (!tentativa || tentativa.estado === "FALHA") &&
            <a href={href} rel="noopener noreferrer" target="_blank" className={btnSecundario}>Abrir {canal === "EMAIL" ? "e-mail" : nome} ↗</a>}
          {!tentativa && !bloqueado && api && para && (canal === "EMAIL" || contato === "AUTORIZADO") &&
            <details className="border-t border-contorno pt-3">
              <summary className="cursor-pointer text-xs font-semibold text-oliva-escura">Enviar diretamente pelo Brisa</summary>
              <div className="pt-3">
                <Operacao campos={{pessoa,id,acao:"enviar",canal,destinoHash:hash(para)}} rotulo={"Enviar por "+nome}
                  confirmar="Conferi o contato e tenho autorização para este envio."/>
              </div>
            </details>}
        </div>;
      }))}
    </div> : <p className="text-xs">Link local de teste. O envio externo está desativado.</p>}
    <CopiarLink link={link}/>
    {!canais.email && !canais.whatsapp && <p className="text-xs text-tinta-suave">O envio direto pelo Brisa ainda não está configurado. Você pode enviar pelo seu aplicativo.</p>}
  </div>;
}
