import { acessoAtual, exigirPaginaAcesso } from "@/lib/acesso/servidor";
import { hojeISO, parsePeriodoExato, presetsPeriodo } from "@/lib/dominio/periodo";
import { diasDoMes, mesValido } from "@/lib/relatorios/fluxo";
import { consultarIndicadores } from "./dados";
import { Estudio } from "./estudio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Indicadores — Brisa" };

type Filtros = { de?: string; ate?: string; mes?: string };

export default async function Indicadores({ searchParams }: { searchParams: Promise<Filtros> }) {
  await exigirPaginaAcesso("/indicadores");
  const [sp, acesso] = await Promise.all([searchParams, acessoAtual()]);
  const hoje = hojeISO();
  const atalhos = presetsPeriodo(hoje);
  const padrao = typeof sp.mes === "string" && mesValido(sp.mes) ? diasDoMes(sp.mes) : atalhos[2];
  const periodo = parsePeriodoExato(typeof sp.de === "string" ? sp.de : undefined, typeof sp.ate === "string" ? sp.ate : undefined)
    ?? parsePeriodoExato(padrao.de, padrao.ate)!;
  const indicadores = await consultarIndicadores(periodo, hoje);
  return <Estudio key={acesso.usuarioId} usuario={acesso.usuarioId} indicadores={indicadores} periodo={periodo} atalhos={atalhos} />;
}
