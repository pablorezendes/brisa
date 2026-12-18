import Link from "next/link";
import type { ConfiguracaoFiscal } from "@prisma/client";
import { Badge, Card } from "@/components/ui";
import { prisma } from "@/lib/db";
import { hashConfiguracaoFiscal, ROTA_FISCAL } from "@/lib/fiscal/dominio";
import { situacaoEmailFiscal } from "@/lib/fiscal/email-automatico";
import { lerSelecao, type TributacaoLocacao } from "@/lib/fiscal/eventos-aluguel";
import { infraestruturaFiscal } from "@/lib/fiscal/focus";
import { opcoesAluguel } from "@/lib/fiscal/politica-aluguel";
import { alterarAutomacao } from "../actions";
import { botaoFiscal, botaoFiscalSecundario, CampoFiscal } from "../_ui";
import { RegrasContratos } from "./regras-contratos";
import { listarComplementos } from "@/lib/fiscal/complementos";
import { Complementos } from "./complementos";

const estados: Record<string, string> = {
  AGUARDANDO: "Na fila", CONSULTAR: "Consultando autorização", TESTADA: "Teste autorizado",
  EMAIL: "Aguardando e-mail", ENVIANDO: "Enviando", ENVIADA: "E-mail aceito",
  EMAIL_INCERTO: "Verificar no Resend", PENDENCIA: "Requer atenção",
};
const pendencias = ["PENDENCIA", "EMAIL_INCERTO"];
const caminho = ROTA_FISCAL + "/configuracao";

export async function Automacao({ config, pagina, tomador }: { config: ConfiguracaoFiscal | null; pagina?: string; tomador?: string }) {
  const filtro = { estado: { in: pendencias } };
  const [auto, opcoes, email, total, recentes] = await Promise.all([
    prisma.automacaoFiscal.findUnique({ where: { id: "goiania" } }),
    opcoesAluguel(prisma), situacaoEmailFiscal(),
    prisma.emissaoAluguel.count({ where: filtro }),
    prisma.emissaoAluguel.findMany({ where: { estado: { notIn: pendencias } }, orderBy: { atualizadoEm: "desc" }, take: 8 }),
  ]);
  const ultima = Math.max(1, Math.ceil(total / 10));
  const complementos = await listarComplementos(prisma, opcoes.contratos);
  const respostas = await prisma.conviteAtualizacao.count({ where: { estado: "RESPONDIDO" } });
  const atual = Math.min(ultima, Math.max(1, parseInt(pagina ?? "1", 10) || 1));
  const abertas = total ? await prisma.emissaoAluguel.findMany({
    where: filtro, orderBy: [{ atualizadoEm: "desc" }, { id: "asc" }], skip: (atual - 1) * 10, take: 10,
  }) : [];
  const notas = await prisma.notaFiscalServico.findMany({
    where: { id: { in: abertas.flatMap(e => e.notaId ? [e.notaId] : []) } }, select: { id: true, status: true },
  });
  const selecao = lerSelecao(auto?.contratos ?? "{}");
  const locacao: Partial<TributacaoLocacao> = JSON.parse(auto?.locacao ?? "{}");
  const ambiente = config?.ambiente ?? "HOMOLOGACAO";
  const producao = ambiente === "PRODUCAO";
  const municipal = infraestruturaFiscal(ambiente);
  const nacional = infraestruturaFiscal(ambiente, true);
  const fila = process.env.FISCAL_FILA_ATIVA === "1";
  const configHash = config ? hashConfiguracaoFiscal(config) : "";
  const versao = auto?.atualizadoEm.toISOString() ?? "";
  const ativa = auto?.ativa && auto.configHash === configHash && config?.habilitada;
  const podeAtivar = config?.habilitada && fila && (!producao || email.pronto);
  const versoes = <>
    <input type="hidden" name="versao" value={versao}/>
    <input type="hidden" name="configHash" value={configHash}/>
  </>;
  const rotulos = new Map(opcoes.contratos.map(c => [c.chave, c.rotulo]));
  const qtd = Object.keys(selecao).length;

  return <Card className="mb-5 overflow-hidden text-xs leading-relaxed">
    <div className="flex flex-wrap items-start justify-between gap-3 bg-[#103235] p-5 text-white sm:p-6">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[.15em] text-[#a8e1cf]">{producao ? "Produção" : "Homologação"} · {qtd} {qtd === 1 ? "contrato selecionado" : "contratos selecionados"}</p>
        <h2 className="mt-1 text-xl font-bold">Automação de aluguéis</h2>
        <p className="mt-1 max-w-3xl text-white/85">Emita no faturamento. Se ainda não houver nota, a quitação integral inicia o mesmo processo.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Badge cor={ativa && fila ? "verde" : "ambar"}>{!fila ? "Fila desligada" : ativa ? producao ? "Emissão ativa" : "Em teste" : "Desligada"}</Badge>
        {auto?.ativa && <form action={alterarAutomacao}><button name="acao" value="pausar" className={botaoFiscalSecundario}>Pausar</button></form>}
      </div>
    </div>
    <ol className="grid divide-y divide-contorno border-b border-contorno lg:grid-cols-3 lg:divide-x lg:divide-y-0">
      {[
        ["01", "Faturamento ou quitação", "Marque o aluguel na nova conta a receber. No Sicoob, só vale a liquidação conciliada de um boleto vinculado ao Brisa."],
        ["02", "Uma nota por cobrança", "Na administração, o proprietário recebe a nota da taxa. Na locação própria, o inquilino recebe a nota do aluguel. Repasses ficam de fora."],
        ["03", "E-mail após autorização", producao ? "O cliente recebe o número e o link da nota autorizada. Se faltarem dados, a pendência aparece aqui." : "Em homologação, a Focus recebe os testes. Nenhum cliente recebe e-mail."],
      ].map(([n, titulo, texto]) => <li key={n} className="flex items-start gap-3 p-5">
        <span className="rounded-lg bg-[#e9f3ef] px-2 py-1 font-mono font-bold text-oliva-escura">{n}</span>
        <div><h3 className="text-[13px] font-bold text-tinta">{titulo}</h3><p className="mt-1 text-tinta-suave">{texto}</p></div>
      </li>)}
    </ol>
    <div className="space-y-4 p-5 sm:p-6">
      <div className="grid gap-3 md:grid-cols-3">
        <div><strong>Administração · Goiânia</strong><p className="text-tinta-suave">{municipal.token ? "Token municipal configurado" : "Falta o token municipal da Focus"} · <a className="text-oliva-escura underline" href="#emitente">Configurar emitente</a></p></div>
        <div><strong>Locação própria · Nacional</strong><p className="text-tinta-suave">{!nacional.token ? "Falta o token da rota nacional" : producao && !nacional.producaoLiberada ? "Liberação nacional pendente" : "Token da rota nacional configurado"}</p></div>
        <div><strong>E-mail do cliente</strong><p className="text-tinta-suave">{email.motivo} <Link href="/financeiro/automacoes" className="text-oliva-escura underline">Configurar e-mail</Link></p></div>
      </div>
      {!config?.habilitada && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Você já pode salvar os contratos. Para iniciar os testes, configure o emitente e habilite a transmissão em homologação.</p>}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h3 className="font-bold">Dados do cliente para a NFS-e</h3>
          <p className="mt-1 text-sm text-tinta-suave">Peça os dados por e-mail ou WhatsApp e confira as respostas antes de usá-las nas próximas notas.</p>
        </div>
        <Link href="/cadastros/pessoas/atualizacao" className={botaoFiscalSecundario}>
          {respostas ? "Conferir respostas (" + respostas + ")" : "Solicitar atualização cadastral"}
        </Link>
      </Card>
      <Complementos itens={complementos} inicial={tomador}/>
      <details className="rounded-xl border border-contorno">
        <summary className="cursor-pointer bg-fundo p-4 text-[13px] font-semibold text-oliva-escura">Regras por contrato · {qtd} selecionado(s)</summary>
        <form key={versao + configHash} action={alterarAutomacao} className="space-y-5 p-4">
          {versoes}
          <RegrasContratos {...opcoes} selecao={selecao}/>
          <div className="rounded-xl bg-fundo p-4">
            <h3 className="font-bold">Somente para locação própria</h3>
            <p className="mt-1 text-tinta-suave">Confirme o enquadramento com a contabilidade e a rota nacional com a Focus. A classificação 99.03.01 exige dados do imóvel. O teste de administração não libera esta operação.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <CampoFiscal nome="indicador" titulo="Indicador de operação · 02XXXX" obrigatorio={false} max={6} valor={locacao.indicador}/>
              <CampoFiscal nome="cst" titulo="CST IBS/CBS · 3 dígitos" obrigatorio={false} max={3} valor={locacao.cst}/>
              <CampoFiscal nome="classificacao" titulo="Classificação IBS/CBS · 6 dígitos" obrigatorio={false} max={6} valor={locacao.classificacao}/>
            </div>
          </div>
          <p>A ativação vale para os próximos eventos e retoma a fila deste ambiente. Nenhuma busca retroativa será feita. Confira se outra plataforma já emitiu notas para os títulos em aberto.</p>
          {podeAtivar && <label className="flex items-start gap-2 font-semibold"><input type="checkbox" name="confirmar" className="mt-0.5"/>
            {producao ? "Validei com a contabilidade e autorizo a emissão real e o envio de e-mails nestes contratos." : "Autorizo o envio dos testes à Focus, sem validade fiscal e sem enviar e-mails."}</label>}
          <div className="flex flex-wrap gap-3">
            <button name="acao" value="salvar" className={botaoFiscalSecundario}>{auto?.ativa ? "Salvar e pausar" : "Salvar sem ativar"}</button>
            <button name="acao" value="ativar" disabled={!podeAtivar} className={botaoFiscal}>{producao ? "Ativar em produção" : "Ativar homologação"}</button>
          </div>
        </form>
      </details>
      {(total > 0 || recentes.length > 0) && <details open={total > 0} id="fila" className="scroll-mt-24 rounded-xl border border-contorno">
        <summary className="cursor-pointer p-4 font-bold">Acompanhamento · {total} pendência(s)</summary>
        {[...abertas, ...recentes].map(item => {
          const pendente = pendencias.includes(item.estado);
          const status = notas.find(n => n.id === item.notaId)?.status;
          const retomar = item.estado === "PENDENCIA" && ativa && item.ambiente === ambiente
            && (!item.notaId || status && ["PROCESSANDO","INCERTA","TRANSMITINDO","AUTORIZADA"].includes(status));
          return <article key={item.id} className="space-y-2 border-t border-contorno p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge cor={pendente ? "ambar" : ["ENVIADA","TESTADA"].includes(item.estado) ? "verde" : "azul"}>{estados[item.estado] ?? item.estado}</Badge>
              <strong className="[overflow-wrap:anywhere]">{rotulos.get(item.contrato) ?? "Contrato fora da seleção atual"}</strong>
              {item.notaId && <Link href={ROTA_FISCAL + "/" + item.notaId} className="font-semibold text-oliva-escura underline">Ver nota</Link>}
            </div>
            <p className="text-tinta-suave">{item.data.split("-").reverse().join("/")} · {item.evento === "QUITACAO" ? "Quitação" : "Faturamento"} · {item.canal} · {item.ambiente === "PRODUCAO" ? "Produção" : "Teste"} · {item.origemId.slice(-8)}</p>
            {item.motivo && <p>{item.motivo}</p>}
            {retomar && <form action={alterarAutomacao} className="flex flex-wrap items-center gap-3">
              {versoes}
              <input type="hidden" name="item" value={item.id}/>
              <input type="hidden" name="versaoItem" value={item.atualizadoEm.toISOString()}/>
              <label className="flex items-center gap-2"><input type="checkbox" name="confirmar" required/>
                {item.notaId ? "Conferi e autorizo retomar a consulta e o envio da mesma nota." : "Conferi os dados e autorizo a emissão com a regra atual."}</label>
              <button className={botaoFiscalSecundario} name="acao" value="revalidar">Revalidar</button>
            </form>}
          </article>;
        })}
        {ultima > 1 && <nav className="flex flex-wrap items-center gap-4 border-t border-contorno p-4 font-semibold">
          {atual > 1 && <Link href={caminho + "?fila=" + (atual - 1) + "#fila"}>Anteriores</Link>}
          Pendências · página {atual} de {ultima}
          {atual < ultima && <Link href={caminho + "?fila=" + (atual + 1) + "#fila"}>Próximas</Link>}
        </nav>}
      </details>}
    </div>
  </Card>;
}
