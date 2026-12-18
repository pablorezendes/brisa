import Link from "next/link";
import { Card, PageHeader, btnSecundario } from "@/components/ui";
import { exigirPaginaAcesso, exigirPermissaoAcesso } from "@/lib/acesso/servidor";
import { exigirAcessoFiscal } from "@/lib/fiscal/acesso";
import { identidade } from "@/lib/atualizacao-cadastral/dados";
import { filtroGovernanca } from "@/lib/governanca/filtros";
import { prisma } from "@/lib/db";
import { ListaClientes } from "./controles";
import { Cliente } from "./cliente";

export const metadata = {title:"Atualização cadastral — Brisa"};

export default async function Atualizacao({searchParams}:{searchParams:Promise<{pessoa?:string}>}) {
  await exigirPaginaAcesso("/cadastros/pessoas/atualizacao");
  await exigirPermissaoAcesso("cadastros.sensiveis",{global:true});
  await exigirPermissaoAcesso("cadastros.editar",{global:true});
  await exigirPermissaoAcesso("fiscal.editar",{global:true});
  await exigirAcessoFiscal();
  const {pessoa} = await searchParams;
  const [pessoas, convites, perfis] = await Promise.all([
    prisma.pessoa.findMany({
      where:{ativo:true,...await filtroGovernanca(prisma,"PESSOA")},
      select:{id:true,nome:true,origem:true,legadoId:true,cpfCnpj:true,papeis:{select:{papel:true}}},
      orderBy:{nome:"asc"},
    }),
    prisma.conviteAtualizacao.findMany({where:{abertoPara:{not:null}},select:{pessoaId:true,estado:true,expiraEm:true,identidade:true}}),
    prisma.cadastroFiscalCliente.findMany({select:{pessoaId:true,identidade:true}}),
  ]);
  const abertos = new Map(convites.map(c => [c.pessoaId,c]));
  const aprovados = new Map(perfis.map(p => [p.pessoaId,p.identidade]));
  const agora = new Date();
  const itens = pessoas.map(p => {
    const c = abertos.get(p.id);
    const papeis = new Set(p.papeis.map(r => r.papel));
    const papel = papeis.has("INQUILINO") ? "Inquilino" : papeis.has("PROPRIETARIO") ? "Proprietário"
      : papeis.has("FORNECEDOR") ? "Fornecedor" : "Pessoa";
    const situacao = c?.estado === "RESPONDIDO" ? "Conferir" :
      c ? c.expiraEm <= agora || c.identidade !== identidade(p) ? "Renovar" : "Aguardando"
        : aprovados.get(p.id) === identidade(p) ? "Aprovado" : "Sem solicitação";
    return {id:p.id,nome:p.nome,papel,situacao,origem:p.origem === "WIDESYS" ? "Widesys" : "Brisa"};
  });
  const prioridade = (i:typeof itens[number]) => i.situacao === "Conferir" ? 0 : i.situacao === "Aguardando" ? 1 :
    ["Inquilino","Proprietário"].includes(i.papel) ? 2 : 3;
  itens.sort((a,b) => prioridade(a)-prioridade(b));
  const primeiro = itens.find(i => i.situacao === "Conferir");
  const selecionado = itens.find(i => i.id === pessoa);
  return <>
    <PageHeader titulo="Atualização cadastral" descricao="Solicite os dados para a nota fiscal e confira o que o cliente enviou."
      acoes={<Link href="/cadastros/pessoas" className={btnSecundario}>Pessoas e empresas</Link>}/>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(18rem,0.85fr)_minmax(0,1.6fr)]">
      <Card className="overflow-hidden">
        <ListaClientes itens={itens} selecionado={selecionado?.id}/>
      </Card>
      <section id="cliente" className="min-w-0 scroll-mt-24">
        {selecionado ? <Cliente key={selecionado.id} pessoa={selecionado.id}/> : <Card className="overflow-hidden">
          <div className="bg-[#123638] p-6 text-white">
            <p className="text-xs font-bold tracking-widest text-[#9ce0ca]">BRISA · NFS-e</p>
            <h2 className="mt-3 text-xl font-bold">{pessoa ? "Cadastro indisponível" : primeiro ? "Há respostas para conferir" : "Peça a atualização em poucos passos"}</h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/85">O cliente preenche o formulário pelo celular ou computador, sem senha. Os dados anteriores ficam visíveis apenas para a equipe autorizada.</p>
            {primeiro && <Link prefetch={false} href={"?pessoa="+encodeURIComponent(primeiro.id)+"#cliente"} className={btnSecundario+" mt-4"}>Conferir próxima resposta →</Link>}
          </div>
          <ol className="divide-y divide-contorno px-6">
            {[
              ["Gere o link pessoal","Escolha uma pessoa ou empresa na lista. O link vale por sete dias e aceita uma resposta."],
              ["Envie pelo canal de preferência","Abra o WhatsApp ou o e-mail com a mensagem pronta. Confira o contato antes de enviar."],
              ["Aprove os dados fiscais","Use o filtro Conferir para comparar as respostas com o cadastro atual antes de liberar os dados para as próximas notas."],
            ].map(([titulo,descricao],n) => <li className="flex gap-4 py-5" key={titulo}>
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-fundo text-sm font-bold text-oliva-escura">{n+1}</span>
              <div><h3 className="font-semibold">{titulo}</h3><p className="mt-1 text-sm text-tinta-suave">{descricao}</p></div>
            </li>)}
          </ol>
        </Card>}
      </section>
    </div>
  </>;
}
