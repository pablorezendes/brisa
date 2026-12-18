import type { ConviteAtualizacao } from "@prisma/client";
import { Card } from "@/components/ui";
import { prisma } from "@/lib/db";
import { completarLacunas, emailPrincipal } from "@/lib/fiscal/complementos";
import { linkDisponivel, pessoaDisponivel } from "@/lib/atualizacao-cadastral/convites";
import { conferirDocumento, identidade, lerDados, type DadosCliente } from "@/lib/atualizacao-cadastral/dados";
import { Compartilhar } from "./compartilhar";
import { Operacao } from "./controles";

const campos: [keyof DadosCliente, string][] = [
  ["nome","Nome ou razão social"], ["cpfCnpj","CPF/CNPJ"], ["email","E-mail para a nota"], ["telefone","Telefone"],
  ["cep","CEP"], ["endereco","Logradouro"], ["numeroEndereco","Número"], ["complementoEndereco","Complemento"],
  ["bairro","Bairro"], ["cidade","Cidade"], ["uf","UF"], ["municipio","Código IBGE"],
];
function data(d:Date) {
  return d.toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"});
}
function referencia(c:ConviteAtualizacao) {
  return {pessoa:c.pessoaId, id:c.id, versao:c.atualizadoEm.toISOString()};
}

export async function Cliente({ pessoa }: { pessoa: string }) {
  const [p,c,perfil] = await Promise.all([
    pessoaDisponivel(prisma,pessoa),
    prisma.conviteAtualizacao.findFirst({where:{pessoaId:pessoa},orderBy:{criadoEm:"desc"}}),
    prisma.cadastroFiscalCliente.findUnique({where:{pessoaId:pessoa}}),
  ]);
  const atual = perfil && perfil.identidade === identidade(p) ? lerDados(perfil.dados) : null;
  const base = await completarLacunas(prisma, {...p,email:emailPrincipal(p.emails)});
  const anterior = atual || { ...base, municipio:"", telefone:p.telefones.find(t => t.principal)?.telefone || (p.telefones.length === 1 ? p.telefones[0].telefone : "") };
  const novo = c?.estado === "RESPONDIDO" && c.dados ? lerDados(c.dados) : null;
  const link = c && await linkDisponivel(prisma,c);
  const conflito = novo && (c?.identidade !== identidade(p) || !conferirDocumento(p,novo.cpfCnpj) ||
    (perfil && perfil.documento !== novo.cpfCnpj) || (base.cpfCnpj && !conferirDocumento(base,novo.cpfCnpj)));
  const situacao = novo ? "Resposta recebida" : link ? "Aguardando resposta" : c?.estado === "ABERTO" ? "Link indisponível"
    : c?.estado === "RECUSADO" ? "Resposta descartada" : c?.estado === "REVOGADO" ? "Link revogado"
    : atual ? "Cadastro aprovado" : "Novo convite";
  const comparacao = <div className="mt-3 overflow-hidden rounded-xl border border-contorno text-xs">
    <div className={"grid gap-2 bg-fundo p-3 font-bold "+(novo ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2")}>
      <span className={novo ? "hidden sm:block" : ""}>Campo</span><span>Cadastro atual</span>{novo && <span>Resposta do cliente</span>}
    </div>
    {campos.map(([k,titulo]) => {
      const mudou = novo && (anterior[k] ?? "") !== novo[k];
      return <div key={k} className={"grid gap-2 border-t border-contorno p-3 wrap-anywhere "+(novo ? "grid-cols-2 sm:grid-cols-3 " : "grid-cols-2 ")+(mudou ? "bg-emerald-50/60" : "")}>
        <span className={"text-tinta-suave "+(novo ? "col-span-2 sm:col-span-1" : "")}>{titulo}</span>
        <span>{anterior[k] || "—"}</span>
        {novo && <span className={mudou ? "font-bold text-oliva-escura" : ""}>{novo[k] || "—"}</span>}
      </div>;
    })}
  </div>;
  return <Card className="space-y-5 p-4 sm:p-6">
    <div className="border-b border-contorno pb-4">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-oliva-escura" role="status">{situacao}</div>
      <h2 className="text-xl font-bold wrap-anywhere">{p.nome}</h2>
      <p className="mt-1 text-xs text-tinta-suave">{p.origem === "WIDESYS" ? "Widesys" : "Brisa"} · {p.cpfCnpj || "Sem documento na origem"}</p>
      {atual && perfil && <p className="mt-2 text-xs font-semibold text-oliva-escura">Dados fiscais aprovados em {data(perfil.aprovadoEm)}</p>}
      {perfil && !atual && <p className="mt-2 text-sm text-amber-800">A identificação mudou desde a última aprovação. Solicite uma nova atualização.</p>}
    </div>
    {novo && c ? <>
      <div>
        <h3 className="font-bold">Confira os dados para a nota</h3>
        <p className="mt-1 text-xs text-tinta-suave">Recebido em {c.respondidoEm && data(c.respondidoEm)}. As alterações estão em destaque. Confirme mudanças de contato por um canal já conhecido.</p>
        {comparacao}
      </div>
      {conflito ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">A identificação diverge do cadastro. Confira o titular e descarte a resposta incorreta antes de gerar um novo link.</p>
        : <Operacao campos={{...referencia(c),acao:"aprovar"}} rotulo="Aprovar dados para NFS-e"
          confirmar="Conferi o titular, o documento e o e-mail para as próximas notas."/>}
      <details className="border-t border-contorno pt-3">
        <summary className="cursor-pointer text-sm font-medium text-red-700">Descartar resposta</summary>
        <div className="mt-3"><Operacao campos={{...referencia(c),acao:"recusar"}} secundaria rotulo="Descartar resposta" confirmar="Quero excluir esta resposta e manter os dados anteriores."/></div>
      </details>
    </> : link && c ? <>
      <p className="rounded-lg bg-fundo p-3 text-sm">Válido até <strong>{data(c.expiraEm)}</strong> (Brasília) ou até o cliente responder.</p>
      <Compartilhar pessoa={pessoa} id={c.id} link={link}/>
      <details className="border-t border-contorno pt-3">
        <summary className="cursor-pointer text-sm font-medium text-red-700">Revogar link</summary>
        <div className="mt-3"><Operacao campos={{...referencia(c),acao:"revogar"}} secundaria rotulo="Revogar agora" confirmar="Quero impedir novas respostas por este link."/></div>
      </details>
    </> : <>
      <div className="space-y-3">
        <h3 className="font-semibold">Solicitar dados para a NFS-e</h3>
        <p className="text-sm leading-relaxed text-tinta-suave">O cliente informa identificação, e-mail, endereço e, se quiser, telefone. O link vale por sete dias e aceita uma resposta. Depois de gerar, escolha WhatsApp ou e-mail.</p>
        <Operacao campos={{pessoa,acao:"gerar"}} rotulo={c ? "Gerar novo link" : "Gerar link pessoal"}/>
      </div>
    </>}
    {!novo && <details open={!!atual && !link} className="border-t border-contorno pt-3">
      <summary className="cursor-pointer text-sm font-semibold text-oliva-escura">Ver dados fiscais atuais</summary>
      {comparacao}
    </details>}
    <p className="text-xs leading-relaxed text-tinta-suave">Só uma aprovação atualiza o perfil fiscal deste cliente no Brisa. A origem, as notas anteriores e os lançamentos financeiros são preservados.</p>
  </Card>;
}
