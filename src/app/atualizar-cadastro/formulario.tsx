"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import s from "./cadastro.module.css";

const inicial = {
  nome: "", cpfCnpj: "", email: "", telefone: "", cep: "", endereco: "", numeroEndereco: "",
  complementoEndereco: "", bairro: "", cidade: "", uf: "",
};
type Dados = typeof inicial;
type Campo = keyof Dados;
type Erros = Partial<Record<Campo | "confirmar", string>>;
type Resposta = { ok: boolean; erro?: string; campos?: Erros; indisponivel?: boolean };
type Estado = "verificando" | "indisponivel" | "falha" | "formulario" | "sucesso";
const etapas = ["Identificação", "Endereço", "Revisão"];
const identificacao: Campo[] = ["nome", "cpfCnpj", "email", "telefone"];
const endereco: Campo[] = ["cep", "endereco", "numeroEndereco", "complementoEndereco", "bairro", "cidade", "uf"];
const ufs = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
const digitos = (texto: string) => texto.replace(/\D/g, "");

function mascara(campo: Campo, texto: string) {
  const d = digitos(texto);
  if (campo === "cpfCnpj") return d.length <= 11
    ? d.replace(/^(\d{3})(\d)/, "$1.$2").replace(/\.(\d{3})(\d)/, ".$1.$2").replace(/\.(\d{3})\.(\d{3})(\d)/, ".$1.$2-$3")
    : d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d*)$/, (_, a, b, c, e, f) => a + "." + b + "." + c + "/" + e + (f ? "-" + f : ""));
  if (campo === "cep") return d.replace(/^(\d{5})(\d)/, "$1-$2");
  if (campo === "telefone") {
    const n = d.length > 11 && d.startsWith("55") ? d.slice(2) : d;
    if (n.length <= 2) return n;
    return "(" + n.slice(0, 2) + ") " + n.slice(2).replace(/^(\d{4,5})(\d{4})$/, "$1-$2");
  }
  return texto;
}

function documentoValido(d: string) {
  if (![11, 14].includes(d.length) || /^(\d)\1+$/.test(d)) return false;
  const pesos = d.length === 11 ? [11, 10, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return [1, 0].every(inicio => {
    const resto = pesos.slice(inicio).reduce((total, peso, i) => total + peso * Number(d[i]), 0) % 11;
    return Number(d.at(-1 - inicio)) === (resto < 2 ? 0 : 11 - resto);
  });
}

function validar(d: Dados, passo: number): Erros {
  const erros: Erros = {};
  if (passo !== 1) {
    if (d.nome.trim().length < 2 || !/\p{L}/u.test(d.nome)) erros.nome = "Informe o nome completo ou a razão social.";
    if (!documentoValido(digitos(d.cpfCnpj))) erros.cpfCnpj = "Confira os dígitos do CPF ou CNPJ.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) erros.email = "Informe um e-mail válido para receber a nota.";
    if (d.telefone && !/^[1-9]\d(?:[2-5]\d{7}|9\d{8})$/.test(digitos(d.telefone))) erros.telefone = "Inclua o DDD e o número de telefone.";
  }
  if (passo !== 0) {
    if (digitos(d.cep).length !== 8 || digitos(d.cep) === "00000000") erros.cep = "Informe os 8 dígitos do CEP.";
    if (!d.endereco.trim()) erros.endereco = "Informe o logradouro.";
    if (!d.numeroEndereco.trim()) erros.numeroEndereco = "Informe o número ou S/N.";
    if (!d.bairro.trim()) erros.bairro = "Informe o bairro.";
    if (!d.cidade.trim()) erros.cidade = "Informe a cidade.";
    if (!ufs.includes(d.uf)) erros.uf = "Selecione a UF.";
  }
  return erros;
}

async function solicitar(token: string, dados?: Dados): Promise<Resposta> {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), 25000);
  try {
    const resposta = await fetch("/api/atualizar-cadastro", {
      method: "POST", cache: "no-store", mode: "same-origin", credentials: "omit", redirect: "error", referrerPolicy: "strict-origin",
      signal: controle.signal, headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(dados ? {
        acao: "enviar", token, dados: {
          ...dados, cpfCnpj: digitos(dados.cpfCnpj), telefone: digitos(dados.telefone), cep: digitos(dados.cep), confirmar: true,
        },
      } : { acao: "verificar", token }),
    });
    const resultado: Resposta = await resposta.json();
    if (typeof resultado?.ok !== "boolean" || (resultado.ok && !resposta.ok)) throw new Error();
    return resultado;
  } finally {
    clearTimeout(timer);
  }
}

function Icone({ tipo }: { tipo: "check" | "seta" | "voltar" | "alerta" | "editar" | "enviar" }) {
  const desenho = {
    check: "m5 12 4 4L19 6", seta: "M4 12h16m-7-7 7 7-7 7", voltar: "M20 12H4m7-7-7 7 7 7",
    alerta: "M12 8v5m0 3.5V17M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z",
    editar: "m4 16 12-12a2 2 0 0 1 4 4L8 20l-5 1zm10-10 4 4M12 21h9",
    enviar: "m3 10 18-7-6 18-4-8-8-3Zm8 3L21 3",
  };
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={desenho[tipo]} /></svg>;
}

export function FormularioPublico() {
  const token = useRef("");
  const ocupado = useRef(false);
  const formulario = useRef<HTMLFormElement>(null);
  const [estado, setEstado] = useState<Estado>("verificando");
  const [passo, setPasso] = useState(0);
  const [dados, setDados] = useState(inicial);
  const [confirmar, setConfirmar] = useState(false);
  const [pendente, setPendente] = useState(false);
  const [erros, setErros] = useState<Erros>({});
  const [aviso, setAviso] = useState("");

  const encerrar = useCallback((fim: "indisponivel" | "sucesso") => {
    token.current = "";
    setDados(inicial);
    setConfirmar(false);
    setErros({});
    setAviso("");
    setEstado(fim);
  }, []);

  const verificar = useCallback(async () => {
    const codigo = token.current;
    if (!codigo) return encerrar("indisponivel");
    if (ocupado.current) return;
    ocupado.current = true;
    setEstado("verificando");
    try {
      const resposta = await solicitar(codigo);
      if (token.current !== codigo) return;
      if (resposta.indisponivel) return encerrar("indisponivel");
      if (resposta.ok) setEstado("formulario");
      else setEstado("falha");
    } catch {
      if (token.current === codigo) setEstado("falha");
    } finally {
      ocupado.current = false;
    }
  }, [encerrar]);

  useEffect(() => {
    // O fragmento não chega ao servidor. Não o colocar em estado de navegação,
    // campos ocultos, cookies ou armazenamento do navegador.
    const fragmento = window.location.hash.slice(1);
    if (fragmento) {
      token.current = /^[A-Za-z0-9_-]{43}$/.test(fragmento) ? fragmento : "";
      window.history.replaceState(null, "", window.location.pathname);
    }
    // O segundo ciclo de efeitos em Strict Mode mantém o ref e cancela o
    // primeiro agendamento antes de fazer a única consulta de verificação.
    const timer = window.setTimeout(verificar, 0);
    const sair = () => encerrar("indisponivel");
    window.addEventListener("pagehide", sair);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", sair);
    };
  }, [encerrar, verificar]);

  if (estado !== "formulario") {
    const esperando = estado === "verificando";
    const sucesso = estado === "sucesso";
    const titulo = {
      verificando: "Verificando seu link…", sucesso: "Dados enviados com sucesso",
      indisponivel: "Link indisponível", falha: "Não conseguimos verificar o link",
    }[estado];
    const texto = {
      verificando: "Em instantes você poderá preencher seus dados.",
      sucesso: "Obrigado! A equipe da Brisa vai conferir as informações. Você já pode fechar esta página.",
      indisponivel: "Se já enviou os dados, não precisa repetir. Caso contrário, abra o link completo da mensagem da Brisa ou solicite um novo à equipe.",
      falha: "Confira sua conexão e tente de novo. Não é necessário recarregar a página.",
    }[estado];
    return <div className={s.status} role="status" aria-live="polite">
      <span className={esperando ? s.spinner : sucesso ? s.sucesso : s.alerta}>
        {!esperando && <Icone tipo={sucesso ? "check" : "alerta"} />}
      </span>
      <h2>{titulo}</h2><p>{texto}</p>
      {estado === "falha" && <button type="button" className={s.primario} onClick={verificar}>Tentar novamente</button>}
    </div>;
  }

  function abrir(destino: number, mensagem = "", novosErros: Erros = {}) {
    setPasso(destino);
    setAviso(mensagem);
    setErros(novosErros);
    setConfirmar(false);
    requestAnimationFrame(() => {
      const form = formulario.current;
      (form?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form?.querySelector("h2"))?.focus();
    });
  }

  function corrigir(campos: Erros, mensagem?: string) {
    const destino = identificacao.some(c => campos[c]) ? 0 : endereco.some(c => campos[c]) ? 1 : passo;
    abrir(destino, mensagem || "Confira os campos destacados.", campos);
  }

  async function avancar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (ocupado.current || !token.current) return;
    const campos = validar(dados, passo);
    if (passo === 2 && !confirmar) campos.confirmar = "Confirme os dados antes de enviar.";
    if (Object.keys(campos).length) return corrigir(campos);
    const limpos = { ...dados };
    for (const c of [...identificacao, ...endereco]) limpos[c] = limpos[c].trim();
    setDados(limpos);
    if (passo < 2) return abrir(passo + 1);
    ocupado.current = true;
    setPendente(true);
    setAviso("");
    const codigo = token.current;
    try {
      const r = await solicitar(codigo, limpos);
      if (codigo !== token.current) return;
      if (r.ok || r.indisponivel) return encerrar(r.ok ? "sucesso" : "indisponivel");
      if (r.campos && Object.keys(r.campos).length) corrigir(r.campos, r.erro);
      else setAviso(r.erro || "Não foi possível enviar seus dados. Tente novamente.");
    } catch {
      setAviso("Não conseguimos confirmar o envio. Confira sua conexão e tente novamente nesta página.");
    } finally {
      ocupado.current = false;
      setPendente(false);
    }
  }

  function campo(nome: Campo, titulo: string, limite: number, exemplo = "") {
    const numerico = ["cpfCnpj", "cep", "telefone"].includes(nome);
    const atributos = {
      name: nome, id: nome, value: dados[nome], required: !["telefone", "complementoEndereco"].includes(nome),
      "aria-invalid": Boolean(erros[nome]), "aria-describedby": erros[nome] ? nome + "-erro" : undefined,
      onChange: (evento: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const novo = mascara(nome, evento.target.value);
        setDados(anterior => ({ ...anterior, [nome]: novo }));
        setErros(anterior => ({ ...anterior, [nome]: undefined }));
        setAviso("");
      },
    };
    return <div>
      <label htmlFor={nome}>{titulo}{!atributos.required && <span> (opcional)</span>}</label>
      {nome === "uf" ? <select {...atributos}>
        <option value="">UF</option>{ufs.map(uf => <option key={uf} value={uf}>{uf}</option>)}
      </select> : <input {...atributos} maxLength={limite} placeholder={exemplo}
        inputMode={numerico ? "numeric" : undefined} spellCheck={false}
        type={nome === "email" ? "email" : nome === "telefone" ? "tel" : "text"} />}
      {erros[nome] && <small id={nome + "-erro"}>{erros[nome]}</small>}
    </div>;
  }

  function resumo(indice: number, linhas: string[]) {
    return <div className={s.resumo}>
      <div><h3>{etapas[indice]}</h3>
        <button type="button" disabled={pendente} onClick={() => abrir(indice)} aria-label={"Editar " + etapas[indice].toLowerCase()}>
          <Icone tipo="editar" /> Editar
        </button>
      </div>
      {linhas.filter(Boolean).map((linha, i) => <p key={i}>{linha}</p>)}
    </div>;
  }

  return <form ref={formulario} noValidate autoComplete="off" onSubmit={avancar} aria-busy={pendente} className={s.form}>
    <ol className={s.progresso} aria-label="Etapas do cadastro">
      {etapas.map((titulo, i) => <li key={titulo} aria-current={passo === i ? "step" : undefined} className={passo > i ? s.feito : ""}>
        <span>{passo > i ? <Icone tipo="check" /> : i + 1}</span>{titulo}
      </li>)}
    </ol>
    <h2 tabIndex={-1}>{["Quem vai receber a nota?", "Endereço fiscal", "Confira seus dados"][passo]}</h2>
    <p className={s.ajuda}>{[
      "Informe os dados da pessoa ou empresa que deve constar na nota fiscal de serviço (NFS-e).",
      "Use o endereço da pessoa ou empresa informada. Ele pode ser diferente do imóvel alugado.",
      "As notas fiscais serão enviadas para o e-mail informado abaixo.",
    ][passo]}</p>
    {aviso && <div className={s.erro} role="alert"><Icone tipo="alerta" />{aviso}</div>}
    {passo === 0 && <div className={s.campos}>
      {campo("nome", "Nome completo ou razão social", 150)}
      <div className={s.dupla}>
        {campo("cpfCnpj", "CPF ou CNPJ", 18, "Somente números")}
        {campo("telefone", "Celular", 19, "(00) 00000-0000")}
      </div>
      {campo("email", "E-mail para receber a nota", 254, "nome@exemplo.com.br")}
    </div>}
    {passo === 1 && <div className={s.campos}>
      <div className={s.linha}>
        {campo("cep", "CEP", 10, "00000-000")}
        {campo("endereco", "Logradouro", 255, "Rua, avenida…")}
      </div>
      <div className={s.linha}>
        {campo("numeroEndereco", "Número", 60)}
        {campo("complementoEndereco", "Complemento", 156)}
      </div>
      {campo("bairro", "Bairro", 60)}
      <div className={s.cidade}>
        {campo("cidade", "Cidade", 100)}
        {campo("uf", "Estado", 2)}
      </div>
    </div>}
    {passo === 2 && <>
      {resumo(0, [dados.nome, dados.cpfCnpj, dados.email, dados.telefone])}
      {resumo(1, [[dados.endereco, dados.numeroEndereco, dados.complementoEndereco].filter(Boolean).join(", "),
        dados.bairro + " · " + dados.cidade + " / " + dados.uf, "CEP " + dados.cep])}
      <label className={s.confirmacao}>
        <input required type="checkbox" checked={confirmar} disabled={pendente} aria-invalid={Boolean(erros.confirmar)}
          aria-describedby={erros.confirmar ? "confirmar-erro" : undefined}
          onChange={e => { setConfirmar(e.target.checked); setErros({}); setAviso(""); }} />
        Confirmo que os dados são verdadeiros e autorizo seu uso pela Brisa para atualizar o cadastro, emitir e enviar a NFS-e.
      </label>
      {erros.confirmar && <small id="confirmar-erro">{erros.confirmar}</small>}
    </>}
    <div className={s.acoes}>
      {passo > 0 && <button type="button" disabled={pendente} onClick={() => abrir(passo - 1)} className={s.voltar}>
        <Icone tipo="voltar" /> Voltar
      </button>}
      <button type="submit" className={s.primario} disabled={pendente}>
        {pendente ? "Enviando…" : passo < 2 ? "Continuar" : "Enviar dados"}
        {!pendente && <Icone tipo={passo < 2 ? "seta" : "enviar"} />}
      </button>
    </div>
  </form>;
}
