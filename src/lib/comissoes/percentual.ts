/** Unidades centesimais de percentual. Vazio não é zero. */
export function lerPercentual(texto: string): number | undefined {
  const partes = /^(\d{1,3})(?:[,.](\d{1,2}))?$/.exec(texto.trim());
  if (!partes) return;
  const bps = Number(partes[1]) * 100 + Number((partes[2] ?? "").padEnd(2, "0"));
  return bps <= 10_000 ? bps : undefined;
}

export function percentual(bps: number) {
  return (bps / 100).toFixed(2).replace(".", ",");
}
