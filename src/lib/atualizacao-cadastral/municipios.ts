import tabela from "./municipios-ibge.json";

// Fonte e data de consulta em municipios-ibge.json. Cada entrada é composta
// pelo código de sete dígitos, um espaço e a grafia oficial do município.
function nomeComparavel(cidade: string) {
  const nome = cidade.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().replace(/\s+/g, " ").replace(/[’‘]/g, "'").replace(/ *(['-]) */g, "$1");
  return /^[a-zA-Z '-]+$/.test(nome) ? nome.toUpperCase() : "";
}

const codigos = new Map<string, string | null>();
for (const [uf, municipios] of Object.entries(tabela.porUF)) {
  for (const linha of municipios) {
    const codigo = linha.slice(0, 7);
    const nome = nomeComparavel(linha.slice(8));
    if (!nome || !/^\d{7} /.test(linha)) continue;
    const chave = uf + ":" + nome;
    // Uma futura atualização pode introduzir duas grafias indistinguíveis.
    codigos.set(chave, codigos.has(chave) && codigos.get(chave) !== codigo ? null : codigo);
  }
}

/** Busca exata na UF informada, sem aproximações nem consultas de rede. */
export function codigoMunicipio(cidade: string, uf: string): string | null {
  if (typeof cidade !== "string" || typeof uf !== "string" || !/^[A-Za-z]{2}$/.test(uf.trim())) return null;
  return codigos.get(uf.trim().toUpperCase() + ":" + nomeComparavel(cidade)) ?? null;
}
