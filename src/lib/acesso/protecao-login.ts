import { createHash, timingSafeEqual } from "node:crypto";

export function exigeCodigoInicial() {
  return process.env.NODE_ENV === "production" || !!process.env.BRISA_CODIGO_INICIAL;
}

export function codigoInicialValido(informado: string) {
  if (!exigeCodigoInicial()) return true;
  const codigo = process.env.BRISA_CODIGO_INICIAL?.trim();
  if (!codigo || codigo.length < 32 || codigo.length > 256 ||
      codigo === process.env.AUTH_SECRET?.trim() || informado.length > 256) return false;
  const resumo = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(resumo(codigo), resumo(informado.trim()));
}

// Janela móvel por processo. A reserva ocorre antes de consultar o banco ou
// calcular scrypt, inclusive para requisições que chegam simultaneamente.
export function limitarLogin() {
  let tentativas: { chave: string; inicio: number }[] = [];
  return {
    reservar(chave: string) {
      const inicio = Date.now();
      tentativas = tentativas.filter(t => inicio - t.inicio < 60_000);
      if (tentativas.length >= 120 || tentativas.filter(t => t.chave === chave).length >= 8) return false;
      tentativas.push({ chave, inicio });
      return true;
    },
    sucesso(chave: string) {
      tentativas = tentativas.filter(t => t.chave !== chave);
    },
  };
}
