"use client";

import { useState, type ComponentProps } from "react";
import { formatarBRL } from "@/lib/dominio/dinheiro";
import { valorLancamento } from "@/lib/dominio/lancamento-manual";
import { FormularioLancamentoManual } from "./formulario-lancamento-manual";
import { inputBase, Sigilo } from "./ui";

export const campoConta = inputBase + " mt-1 w-full min-w-0 font-normal";
export type AcaoNovaConta = ComponentProps<typeof FormularioLancamentoManual>["acao"];

type Modo = "ABERTO" | "TOTAL" | "PARCIAL";
type Props = Omit<ComponentProps<typeof FormularioLancamentoManual>, "rotuloEnvio"> & {
  tipo: "PAGAR" | "RECEBER";
  hoje: string;
  permiteBaixa: boolean;
  contas?: { id: string; apelido: string }[];
  valor: string;
};

export function DadosConta({ tipo, hoje, valor, aoAlterar }: Pick<Props, "tipo" | "hoje" | "valor"> & {
  aoAlterar: (valor: string) => void;
}) {
  return <>
    <label className="min-w-0 text-sm font-semibold">Valor total (R$)
      <input className={campoConta} name="valor" inputMode="decimal" placeholder="0,00" value={valor} onChange={e => aoAlterar(e.target.value)} required />
    </label>
    <label className="min-w-0 text-sm font-semibold">Vencimento
      <input className={campoConta} type="date" name="vencimento" defaultValue={hoje} required />
    </label>
    <label className="min-w-0 text-sm font-semibold sm:col-span-2">Descrição
      <input className={campoConta} name="descricao" required maxLength={tipo === "PAGAR" ? 1000 : 500}
        placeholder={tipo === "PAGAR" ? "Ex. Manutenção do portão" : "Ex. Aluguel de dezembro"} />
    </label>
  </>;
}

export function FormularioNovaConta({ tipo, hoje, permiteBaixa, contas, valor, children, ...formulario }: Props) {
  const [modo, setModo] = useState<Modo>("ABERTO");
  const [parcial, setParcial] = useState("");
  const pagar = tipo === "PAGAR";
  const situacao = permiteBaixa ? modo : "ABERTO";
  const baixa = situacao !== "ABERTO";
  const operacao = pagar ? "pagamento" : "recebimento";
  const opcoes: [Modo, string][] = [["ABERTO", "Em aberto"], ["TOTAL", pagar ? "Já paguei" : "Recebi tudo"]];
  if (!pagar) opcoes.push(["PARCIAL", "Recebi parte"]);
  const total = valorLancamento(valor.trim());
  const recebido = valorLancamento(parcial.trim());
  const rotulo = baixa ? "Salvar e registrar " + operacao : pagar ? "Salvar conta a pagar" : "Salvar conta a receber";

  return <FormularioLancamentoManual {...formulario} rotuloEnvio={rotulo}>
    {children}
    {permiteBaixa ? (
      <fieldset className="min-w-0 space-y-3">
        <legend className="mb-2 text-sm font-semibold">{pagar ? "Já pagou esta conta?" : "Já recebeu esta cobrança?"}</legend>
        <div className="flex flex-wrap gap-2">
          {opcoes.map(([codigo, texto]) => (
            <label key={codigo} className={"flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[13px] font-semibold " +
              (situacao === codigo ? "border-oliva bg-oliva/5 text-oliva-escura" : "border-contorno hover:border-oliva")}>
              <input type="radio" name="modoPagamento" value={codigo} checked={situacao === codigo}
                onChange={() => setModo(codigo)} className="accent-oliva" />
              {texto}
            </label>
          ))}
        </div>
        {baixa && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 text-sm font-semibold">Data do {operacao}
              <input className={campoConta} type="date" name="dataPagamento" defaultValue={hoje} required />
            </label>
            <label className="min-w-0 text-sm font-semibold">Forma de {operacao}
              <select className={campoConta} name="via">
                <option value="PIX">Pix</option>
                <option value="BOLETO">Boleto</option>
                <option value="DINHEIRO">Dinheiro</option>
                <option value="TRANSFERENCIA">Transferência</option>
                {pagar && <option value="CARTAO_CREDITO">Cartão de crédito</option>}
                {pagar && <option value="CARTAO_DEBITO">Cartão de débito</option>}
              </select>
            </label>
            {pagar && !!contas?.length && (
              <label className="min-w-0 text-sm font-semibold sm:col-span-2">Conta bancária (opcional)
                <select className={campoConta} name="contaBancariaId">
                  <option value="">Sem conta vinculada</option>
                  {contas.map(conta => <option key={conta.id} value={conta.id}>{conta.apelido}</option>)}
                </select>
              </label>
            )}
            {situacao === "PARCIAL" && (
              <label className="min-w-0 text-sm font-semibold">Valor recebido (R$)
                <input className={campoConta} name="recebido" inputMode="decimal" placeholder="0,00" required value={parcial} onChange={e => setParcial(e.target.value)} />
              </label>
            )}
          </div>
        )}
        <p className="text-[13px] leading-relaxed text-tinta-suave" role="status">
          {!baixa ? "A conta ficará em aberto, sem movimentar o caixa." : pagar ? "Ao salvar, o Brisa criará uma saída no caixa. Confirme apenas se ainda não registrou o pagamento."
            : situacao === "TOTAL" ? "O valor total entrará no caixa e a conta ficará quitada."
            : total && recebido && recebido >= total ? "O valor parcial deve ser menor que o total."
            : <>Só o valor recebido entrará no caixa.{total && recebido ? <> Restará receber <strong><Sigilo>{formatarBRL(total - recebido)}</Sigilo></strong>.</> : null}</>}
        </p>
      </fieldset>
    ) : <p className="text-sm text-tinta-suave">A conta será salva em aberto, sem movimentar o caixa.</p>}
  </FormularioLancamentoManual>;
}
