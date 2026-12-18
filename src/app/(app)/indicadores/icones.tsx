const desenhos = {
  area: "M3 20V4M3 20h18M6 13l4-5 5 3 6-7M6 17l4-4 5 2 6-5v7",
  linhas: "M3 19h18M4 14l5-7 5 4 6-7",
  colunas: "M3 20h18M5 16V9h3v7M11 16V4h3v12M17 16v-5h3v5",
  misto: "M3 20h18M5 17v-4m6 4V9m6 8v-5M3 9l7-6 5 4 6-4",
  empilhado: "M5 20V9h5v11zM14 20V4h5v16zM5 14h5m4-4h5",
  rosca: "M21 12a9 9 0 1 1-9-9v5a4 4 0 1 0 4 4zM16 3.9A9 9 0 0 1 20.1 8",
  pizza: "M21 13a9 9 0 1 1-10-10v10ZM14 2a9 9 0 0 1 8 8h-8Z",
  tabela: "M3 5h18v14H3zM3 10h18M3 14.5h18M10 10v9",
  barras: "M3 4v16M7 6h14v2H7zm0 5h8v2H7zm0 5h11v2H7z",
  tela: "M3 4h18v13H3zM12 17v4m-4 0h8M10 8l4 2.5-4 2.5Z",
  expandir: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  calendario: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M3 10h18M8 3v4m8-4v4",
  fechar: "M6 6l12 12M6 18 18 6", antes: "M15 5l-7 7 7 7", depois: "M9 5l7 7-7 7",
  cima: "M5 15l7-7 7 7", baixo: "M5 9l7 7 7-7", mais: "M12 5v14M5 12h14",
  play: "M6 4l14 8-14 8Z", pausa: "M6 5h4v14H6zM14 5h4v14h-4z",
  ok: "M4 12l5 5L20 6", busca: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6",
  menu: "M5 12h.1m6.9 0h.1m6.9 0h.1",
  arrastar: "M9 6h.1m5.9 0h.1M9 12h.1m5.9 0h.1M9 18h.1m5.9 0h.1",
  lua: "M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11Z",
  sol: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.3",
  reiniciar: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
  camadas: "M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
};

export function Icone({ nome, tamanho = 18 }: { nome: keyof typeof desenhos; tamanho?: number }) {
  return <svg width={tamanho} height={tamanho} viewBox="0 0 24 24" fill={nome === "play" || nome === "pausa" ? "currentColor" : "none"}
    stroke="currentColor" strokeWidth={nome === "menu" || nome === "arrastar" ? 3.2 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={desenhos[nome]} />
  </svg>;
}

export function Marca() {
  return <svg width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
    <path d="M8 6h9.5a5.5 5.5 0 0 1 0 11H8V6ZM8 17h11a5 5 0 0 1 0 10H8V17Z" />
    <path d="M3 10c2.2 0 3.1 1.2 5 1.2S10.8 10 13 10" strokeWidth="1.6" />
  </svg>;
}
