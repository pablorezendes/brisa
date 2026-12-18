import type { Metadata } from "next";
import { FormularioPublico } from "./formulario";
import s from "./cadastro.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Atualização cadastral · Brisa",
  description: "Atualize os dados para emissão e envio da sua nota fiscal de serviço.",
  robots: { index: false, follow: false, nocache: true, noarchive: true },
  referrer: "no-referrer",
};

function Paisagem() {
  return <svg className={s.paisagem} viewBox="0 0 410 214" fill="none" aria-hidden="true">
    <circle cx="286" cy="75" r="52" fill="#a0e6c7" opacity=".9" />
    <path d="M0 181Q200 55 410 129V214H0Z" fill="#28635e" />
    <path d="M0 162Q234 105 410 175V214H0Z" fill="#1e504f" />
    <g stroke="#80c7b1" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      <path d="M14 188h385M70 45h57m-36-9h50m206 42h27M29 101h33" />
      <path d="M141 188V69l74-35 42 18v136Z" fill="#163d40" />
      <path d="M215 34v154M142 83l73-32 41 17M142 102l73-28 41 14M142 121l73-24 41 11M142 140l73-21 41 10M142 159l73-18 41 8M142 178l73-15 41 6" />
      <path d="M153 64v124m16-131v131m18-140v140m44-147v147m13-141v141" opacity=".5" />
      <path d="M66 188v-66l61-24 43 16v74Z" fill="#194c4a" />
      <path d="M127 98v90m-53-57 45-16m-45 31 45-14m-45 29 45-12m-45 27 45-10m17-49 25 9m-25 7 25 7m-25 9 25 6m-25 10 25 6" />
      <path d="M248 188v-61l41-35 42 35v61Z" fill="#297065" />
      <path d="m240 133 49-41 50 41m-72 55v-45h17v45m16-29v-16h16v16h-16Z" />
      <path d="M25 188c0-34 13-58 22-58s17 25 17 58m-18-29v29m0-15 7-6m283 21c2-49 13-77 24-77s23 32 24 77m-23-45v45m0-25-9-11m9 22 12-12" fill="#174343" />
      <path d="M48 198h84m9 0h29m78 0h96" opacity=".5" />
    </g>
  </svg>;
}

export default function AtualizarCadastro() {
  return <main className={s.pagina}>
    <div className={s.painel}>
      <header className={s.apresentacao}>
        <div className={s.marca}>
          <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true">
            <rect x=".5" y=".5" width="43" height="43" rx="13" fill="#ffffff0e" stroke="#87ccb958" />
            <path d="M15 12h9a5.5 5.5 0 1 1 0 11h-9zm0 11h11a5 5 0 1 1 0 10H15Z" stroke="#80e3bf" strokeWidth="2.3" />
            <path d="M9 16c6 0 6 3 12 0" stroke="#edfdfa" strokeWidth="1.7" />
          </svg>
          <div>Brisa<span>Gestão de imóveis</span></div>
        </div>
        <div className={s.intro}>
          <h1>Seu cadastro para a nota fiscal</h1>
          <p>A equipe da Brisa vai conferir os dados antes de atualizar seu cadastro. Este envio não gera cobrança.</p>
        </div>
        <Paisagem />
        <p className={s.lacre}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="4.5" y="10" width="15" height="11" rx="2.5" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
          </svg>
          Link pessoal. Não compartilhe.
        </p>
      </header>
      <section className={s.conteudo} aria-label="Atualização dos dados">
        <FormularioPublico />
        <noscript>Ative o JavaScript no navegador e abra novamente o link enviado pela Brisa.</noscript>
      </section>
    </div>
  </main>;
}
