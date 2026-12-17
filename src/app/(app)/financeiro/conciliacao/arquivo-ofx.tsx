"use client";

export function ArquivoOfx() {
  return <input name="arquivo" type="file" accept=".ofx" required
    className="mt-1 block w-full min-w-0 truncate rounded-lg border border-contorno bg-white pr-2 text-sm text-tinta file:mr-3 file:cursor-pointer file:bg-fundo file:px-3 file:py-2.5 file:text-xs file:font-semibold"
    onChange={event => {
      const campo = event.currentTarget, arquivo = campo.files?.[0];
      campo.setCustomValidity(arquivo && (arquivo.size > 800 * 1024 || !/\.ofx$/i.test(arquivo.name))
        ? "Escolha um arquivo .ofx de até 800 KB." : "");
      if (arquivo) campo.reportValidity();
    }}
  />;
}
