"use client";

import { useId, useSyncExternalStore } from "react";
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart,
  ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { abreviarBRL } from "@/lib/dominio/dinheiro";
import { exibir } from "./roteiro";
import type { Formato, Indicador } from "./tipos";
import s from "./indicadores.module.css";

const reduzir = () => window.matchMedia("(prefers-reduced-motion: reduce)");
function assinar(notificar: () => void) {
  const media = reduzir();
  media.addEventListener("change", notificar);
  return () => media.removeEventListener("change", notificar);
}
const semAnimacao = () => reduzir().matches;
const cor = (i: number) => "var(--serie" + i + ")";
const duracao = 820;
type Props = { item: Indicador; formato: Formato; visivel: boolean };

function Distribuicao({ item, formato, visivel, animar }: Props & { animar: boolean }) {
  const parcelas = item.pontos.map((p, i) => ({ nome: p.nome, valor: p.valores[0] ?? 0, indice: i }));
  const total = parcelas.reduce((v, p) => v + p.valor, 0);
  const max = Math.max(1, ...parcelas.map(p => p.valor));
  const circular = formato !== "barras";
  return <div className={circular ? s.circular : s.horizontal}>
    {circular && <div className={s.disco} aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart>
          <Pie data={parcelas.filter(p => p.valor > 0)} dataKey="valor" nameKey="nome" startAngle={90} endAngle={-270}
            innerRadius={formato === "rosca" ? "59%" : "0%"} outerRadius="94%" stroke="var(--fatia)" strokeWidth={2}
            animationDuration={duracao} animationBegin={0} isAnimationActive={animar}>
            {parcelas.filter(p => p.valor > 0).map(p => <Cell key={p.indice} fill={cor(p.indice)} />)}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      {formato === "rosca" && total > 0 && visivel && <div className={s.centroDisco}>
        <b>{exibir(max / total * 100, "percentual")}</b><span>Maior parcela</span>
      </div>}
    </div>}
    <ul className={s.partes}>
      {parcelas.map(p => <li key={p.indice} style={{ color: cor(p.indice) }}>
        {circular && <i />}
        <span className={s.nomeParte} title={p.nome}>{p.nome}</span>
        {!circular && <div className={s.trilho}><div style={{ width: p.valor / max * 100 + "%", animationDelay: p.indice * 55 + "ms" }} /></div>}
        <strong>{visivel ? exibir(p.valor, item.unidade) : "••••"}</strong>
        {circular && total > 0 && visivel && <small>{exibir(p.valor / total * 100, "percentual")}</small>}
      </li>)}
    </ul>
  </div>;
}

function Serie({ item, formato, visivel, animar }: Props & { animar: boolean }) {
  const id = useId().replaceAll(":", "");
  const data = item.pontos.map(p => ({ nome: p.nome, a: p.valores[0], b: p.valores[1] }));
  const abreviar = (n: number) => item.unidade === "brl" ? abreviarBRL(n) : n.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + (item.unidade === "percentual" ? "%" : "");
  const negativo = item.pontos.some(p => p.valores.some(v => v !== null && v < 0));
  const texto = { fill: "var(--eixo)", fontSize: "var(--letraEixo)", fontWeight: 500 };
  const unico = data.length === 1;
  return <div className={s.serie}>
    <ul className={s.legenda}>{item.series.map((n, i) => <li key={n}><i style={{ background: cor(i) }} />{n}</li>)}</ul>
    <div className={s.plot} aria-hidden={!visivel}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={35}>
        <ComposedChart data={data} margin={{ left: 0, right: 16, top: 10, bottom: 0 }} accessibilityLayer={visivel}>
          <defs>{item.series.map((n, i) => <linearGradient key={n} id={id + i} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={cor(i)} stopOpacity={0.35} />
            <stop offset="100%" stopColor={cor(i)} stopOpacity={0.015} />
          </linearGradient>)}</defs>
          <CartesianGrid vertical={false} stroke="var(--grade)" strokeDasharray="3 5" />
          <XAxis dataKey="nome" tickLine={false} axisLine={false} tick={texto} minTickGap={16}
            tickMargin={12} interval="preserveStartEnd" height={40} padding={{ left: 8, right: 4 }} />
          <YAxis tickLine={false} axisLine={false} tick={visivel ? texto : false} tickFormatter={abreviar}
            tickMargin={10} tickCount={5} width={visivel ? "auto" : 8} allowDecimals={item.unidade !== "numero"} />
          {negativo && <ReferenceLine y={0} stroke="var(--eixo)" strokeOpacity={0.6} />}
          {visivel && <Tooltip cursor={{ stroke: "var(--eixo)", strokeDasharray: "4 4", fill: "var(--grade)" }}
            isAnimationActive={false} content={({ active, payload, label }) => active && payload?.length ? (
              <div className={s.tooltip}><b>{label}</b>
                {payload.map(p => <div key={p.dataKey?.toString()}>
                  <span><i style={{ background: cor(p.dataKey === "a" ? 0 : 1) }} />{p.name}</span>
                  <strong>{exibir(Number(p.value), item.unidade)}</strong>
                </div>)}
              </div>
            ) : null} />}
          {item.series.map((nome, i) => {
            const props = { name: nome, dataKey: i ? "b" : "a", isAnimationActive: animar, animationBegin: 0, animationDuration: duracao };
            if (formato === "colunas" || formato === "empilhado" || (formato === "misto" && !i)) {
              return <Bar key={nome} {...props} maxBarSize={56} radius={[5, 5, 0, 0]} fill={cor(i)} stackId={formato === "empilhado" ? "s" : undefined} />;
            }
            const line = { ...props, stroke: cor(i), strokeWidth: 3, dot: data.length > 15 ? false : { r: unico ? 6 : 3.8, strokeWidth: 2, fill: "var(--fatia)" }, activeDot: { r: 5 } };
            return formato === "area" ? <Area key={nome} {...line} type="monotone" fill={"url(#" + id + i + ")"} />
              : <Line key={nome} {...line} type="monotone" />;
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  </div>;
}

export function Grafico(props: Props) {
  const animar = !useSyncExternalStore(assinar, semAnimacao, () => true);
  const { item, formato, visivel } = props;
  if (item.vazio || !item.pontos.length) return <div className={s.semDados}>Sem dados para este indicador no período escolhido.</div>;
  if (formato === "tabela") return <div className={s.tabela} role="region" aria-label={item.titulo} tabIndex={0}>
    <table>
      <thead><tr><th>Referência</th>{item.series.map(n => <th key={n}>{n}</th>)}</tr></thead>
      <tbody>{item.pontos.map((p, j) => <tr key={j}><th scope="row">{p.nome}</th>
        {p.valores.map((v, i) => <td key={i}>{visivel ? exibir(v, item.unidade) : "••••"}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
  if (["rosca", "barras", "pizza"].includes(formato)) return <Distribuicao {...props} animar={animar} />;
  return <Serie {...props} animar={animar} />;
}
