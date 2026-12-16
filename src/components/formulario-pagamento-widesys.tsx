"use client";

import { startTransition, useActionState, useState } from "react";
import { BotaoSigilo, useValoresVisiveis } from "./botao-sigilo";
import { Dinheiro, Sigilo, btnPrimario, inputBase } from "./ui";
import { valorLancamento } from "@/lib/dominio/lancamento-manual";
import { FORMAS_PAGAMENTO, type EstadoPagamento } from "@/lib/pagamentos-widesys/regras";

export function FormularioPagamentoWidesys({ saldo, hoje, acao }: {
  saldo: number; hoje: string;
  acao: (estado: EstadoPagamento, form: FormData) => Promise<EstadoPagamento>;
}) {
  const [estado, enviar, pendente] = useActionState(acao, {});
  const visiveis = useValoresVisiveis();
  const [valor, setValor] = useState((saldo / 100).toFixed(2).replace(".", ","));
  const [vincular, setVincular] = useState(false);
  const [alterado, setAlterado] = useState(false);
  const [mostrarResposta, setMostrarResposta] = useState(false);
  const [escolha, setEscolha] = useState("");
  const coincidencias = mostrarResposta ? estado.coincidencias : undefined;
  const centavos = valorLancamento(valor);
  const valido = centavos !== null && centavos <= saldo;
  return <form data-operacao="contextual" data-alterado={alterado} aria-busy={pendente} className="space-y-4"
    onChange={event => {
      setAlterado(true);
      if (event.target.getAttribute("name") !== "escolha") { setEscolha(""); setMostrarResposta(false); }
    }}
    onSubmit={event => {
      event.preventDefault();
      if (pendente || !visiveis || !valido) return;
      const form = new FormData(event.currentTarget);
      setMostrarResposta(true);
      startTransition(() => enviar(form));
    }}>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-contorno bg-fundo p-4">
      <div><p className="text-xs text-tinta-suave">Saldo em aberto</p>
        <p className="mt-1 text-xl font-bold"><Sigilo><Dinheiro centavos={saldo} /></Sigilo></p>
      </div>
      <BotaoSigilo />
    </div>
    <p className="text-sm">Registre um pagamento já feito. O Brisa não envia dinheiro ao fornecedor.</p>
    {!visiveis && <p role="status" className="text-sm text-tinta-suave">Clique em Ver valores para conferir o saldo e registrar o pagamento.</p>}
    <fieldset disabled={pendente || !visiveis} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="min-w-0 text-sm font-medium">Valor pago (R$)
          <input className={inputBase + " mt-1 w-full"} name="valor" inputMode="decimal" required
            value={visiveis ? valor : ""} placeholder={visiveis ? "0,00" : "••••"} onChange={e => setValor(e.target.value)}
            onFocus={e => e.target.select()} aria-invalid={visiveis && !valido} />
        </label>
        <label className="min-w-0 text-sm font-medium">Data do pagamento
          <input className={inputBase + " mt-1 w-full"} name="dataPagamento" type="date" required defaultValue={hoje} max={hoje} />
        </label>
        <label className="min-w-0 text-sm font-medium">Forma de pagamento
          <select className={inputBase + " mt-1 w-full"} name="via">
            {Object.entries(FORMAS_PAGAMENTO).map(([codigo, rotulo]) => <option key={codigo} value={codigo}>{rotulo}</option>)}
          </select>
        </label>
      </div>
      {visiveis && <div aria-live="polite" className="text-sm">
        {!valido ? <p className="text-erro">Informe um valor positivo até o saldo em aberto.</p>
          : centavos === saldo ? <p>O valor quita esta conta. Para pagar uma parte, reduza o valor acima.</p>
            : <p>Pagamento parcial. Ficará em aberto <strong><Dinheiro centavos={saldo - centavos} /></strong>.</p>}
      </div>}
      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-contorno p-3 text-sm">
        <input type="checkbox" name="somenteVincular" className="mt-1" checked={vincular} onChange={e => setVincular(e.target.checked)} />
        <span><strong>Já lancei esta saída no caixa</strong>
          <span className="mt-1 block text-xs text-tinta-suave">{vincular
            ? "Buscaremos uma saída avulsa nessa data e nesse valor. Nenhuma saída será criada."
            : "Ao confirmar, o Brisa registra uma saída. Se encontrar outra com a mesma data e valor, pedirá sua escolha."}</span>
        </span>
      </label>
      {coincidencias && visiveis && <fieldset className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
        <legend className="px-1 font-semibold">Confira antes de continuar</legend>
        <input type="hidden" name="assinatura" value={coincidencias.assinatura} />
        {coincidencias.repeticao && <p role="alert">Já há um pagamento deste valor e data nesta conta. Se for o mesmo, feche a janela.</p>}
        {coincidencias.opcoes.length > 0 && <p>Encontramos saídas avulsas com a mesma data e valor. Selecione a correspondente para aproveitá-la.</p>}
        {coincidencias.opcoes.map(s => <label key={s.id} className="flex cursor-pointer items-start gap-2 rounded-lg bg-carta p-3">
          <input className="mt-1" name="escolha" required type="radio" checked={escolha === s.id} value={s.id} onChange={() => setEscolha(s.id)} />
          <span className="min-w-0 break-words"><strong>Usar saída existente</strong> · {s.descricao}</span>
        </label>)}
        {!vincular && <label className="flex cursor-pointer items-center gap-2 p-2"><input type="radio" required name="escolha" value="NOVA" checked={escolha === "NOVA"} onChange={() => setEscolha("NOVA")} />É outro pagamento. Criar uma nova saída.</label>}
      </fieldset>}
      {mostrarResposta && estado.erro && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-erro">{estado.erro}</p>}
      <div className="flex justify-end">
        <button type="submit" disabled={!valido || (!!coincidencias && !escolha)} className={btnPrimario}>
          {pendente ? "Aguarde…" : vincular && !coincidencias ? "Buscar saída no caixa" : escolha && escolha !== "NOVA" ? "Vincular e dar baixa" : "Confirmar pagamento"}
        </button>
      </div>
    </fieldset>
  </form>;
}
