import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import type { PoliticaAcesso } from "@/lib/acesso/politica";
import type { LinhaConta } from "@/lib/relatorios/contas";
import type { FluxoConsultado } from "@/lib/relatorios/consulta-fluxo";

const mocks = vi.hoisted(() => ({ acesso: vi.fn(), contas: vi.fn(), fluxo: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/acesso/servidor", () => ({ acessoAtual: mocks.acesso }));
// As verificações de permissão e os geradores de arquivo são os da aplicação.
vi.mock("@/lib/relatorios/contas", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/relatorios/contas")>(), consultarContas: mocks.contas,
}));
vi.mock("@/lib/relatorios/consulta-fluxo", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/relatorios/consulta-fluxo")>(), consultarFluxo: mocks.fluxo,
}));
import { GET } from "./route";

const financeiro: PoliticaAcesso = {
  usuarioId: "usuario-teste", perfil: "FINANCEIRO", ativo: true, global: true, regras: [],
  permissoes: ["relatorios.exportar", "cadastros.sensiveis", "financeiro.ver", "caixa.ver"],
};
const conta: LinhaConta = {
  id: "0123", titulo: "Pessoa de teste", descricao: "Serviço de manutenção", origem: "Widesys",
  competencia: "2026-10", vencimento: "2026-11-20", dataPagamento: "2026-11-10",
  situacao: "Parcial", contabiliza: true, devido: 10500, pago: 7521, aberto: 2979,
};
const fluxo: FluxoConsultado = {
  janela: { conta: "w-1", de: "2026-10-01", ate: "2026-10-31" },
  contas: [{ id: "w-1", nome: "Banco sintético" }], conta: "Banco sintético", aviso: "", semConta: 0,
  inicial: 10000, entradas: 0, saidas: 2510, variacao: -2510, final: 7490,
  linhas: [{ id: "5", data: "2026-10-10", hora: "12:30:00", valor: -2510, saldo: 7490,
    contaChave: "w-1", conta: "Banco sintético", plano: "Manutenção", documento: null, pessoa: "Pessoa de teste", forma: "PIX" }],
};
const baixar = (parametros: string) => GET(new Request("https://brisa.test/api/relatorios/financeiro?" + parametros));

function privado(resposta: Response, status: number) {
  expect(resposta.status).toBe(status);
  expect(resposta.headers.get("Cache-Control")).toBe("private, no-store");
  expect(resposta.headers.get("X-Content-Type-Options")).toBe("nosniff");
}

async function baixarExcel(parametros: string, nome: string) {
  const resposta = await baixar(parametros + "&formato=xlsx");
  privado(resposta, 200);
  expect(resposta.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  expect(resposta.headers.get("Content-Disposition")).toBe(`attachment; filename="brisa-${nome}.xlsx"`);
  const planilha = new ExcelJS.Workbook();
  await planilha.xlsx.load(await resposta.arrayBuffer());
  return planilha.worksheets[0];
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.acesso.mockResolvedValue(financeiro);
  mocks.contas.mockResolvedValue([conta]);
  mocks.fluxo.mockResolvedValue(fluxo);
});

describe("GET /api/relatorios/financeiro", () => {
  it.each(["pagar", "receber", "fluxo"])("barra acesso indevido a %s antes de consultar os lançamentos", async tipo => {
    const negados: PoliticaAcesso[] = [
      { ...financeiro, ativo: false }, { ...financeiro, global: false }, { ...financeiro, perfil: "OPERADOR" },
      { ...financeiro, regras: [{ tipo: "PESSOA", recursoId: "1", efeito: "BLOQUEAR" }] },
      ...["relatorios.exportar", "cadastros.sensiveis", tipo === "fluxo" ? "caixa.ver" : "financeiro.ver"]
        .map(negada => ({ ...financeiro, permissoes: financeiro.permissoes.filter(p => p !== negada) })),
    ];
    for (const acesso of negados) {
      mocks.acesso.mockResolvedValue(acesso);
      privado(await baixar(`tipo=${tipo}&mes=2026-10&formato=pdf`), 403);
    }
    expect(mocks.contas).not.toHaveBeenCalled();
    expect(mocks.fluxo).not.toHaveBeenCalled();
  });

  it("recusa formatos, competências e filtros inválidos antes das consultas", async () => {
    const meses = Array.from({ length: 121 }, (_, i) => "mes=" + (1900 + i) + "-01").join("&");
    const invalidos = [
      "tipo=receber&formato=html&mes=2026-01", "tipo=outro&formato=pdf", "tipo=pagar&formato=xlsx",
      "tipo=receber&formato=pdf&mes=2026-13", "tipo=pagar&formato=pdf&" + meses,
      "tipo=pagar&formato=xlsx&todas=1&estado=VINCULADO", "tipo=receber&formato=pdf&todas=1&situacao=outra",
      "tipo=receber&formato=pdf&todas=1&de=2026-02-29", "tipo=pagar&formato=pdf&todas=1&de=2026-11-02&ate=2026-11-01",
      "tipo=fluxo&formato=pdf&de=2026-11-01", "tipo=fluxo&formato=xlsx&de=2026-01-01&mes=2026-01",
    ];
    for (const parametros of invalidos) privado(await baixar(parametros), 400);
    expect(mocks.contas).not.toHaveBeenCalled();
    expect(mocks.fluxo).not.toHaveBeenCalled();
  });

  it("informa a falta de resultados ou uma conta bancária indisponível sem baixar um arquivo vazio", async () => {
    mocks.contas.mockResolvedValue([]);
    mocks.fluxo.mockResolvedValue(null);
    const vazio = await baixar("tipo=receber&mes=2026-10&formato=pdf");
    privado(vazio, 422);
    expect(vazio.headers.has("Content-Disposition")).toBe(false);
    privado(await baixar("tipo=fluxo&conta=inexistente&de=2026-10-01&ate=2026-10-15&formato=xlsx"), 400);
    expect(mocks.fluxo).toHaveBeenCalledWith({ conta: "inexistente", de: "2026-10-01", ate: "2026-10-15" });
  });

  it("gera um PDF paginado com a marca em cada página e trata a seleção de competências como um conjunto", async () => {
    mocks.contas.mockResolvedValue(Array.from({ length: 40 }, (_, i) => ({
      ...conta, id: String(i), competencia: i % 2 ? "2026-10" : "2026-12",
    })));
    const resposta = await baixar("tipo=pagar&mes=2026-12&mes=2026-10&mes=2026-10&formato=pdf&situacao=aberto");
    privado(resposta, 200);
    expect(mocks.contas).toHaveBeenCalledTimes(1);
    expect(mocks.contas).toHaveBeenCalledWith("PAGAR", ["2026-10", "2026-12"], expect.any(URLSearchParams));
    expect(mocks.contas.mock.calls[0][2].get("situacao")).toBe("aberto");
    expect(resposta.headers.get("Content-Type")).toBe("application/pdf");
    expect(resposta.headers.get("Content-Disposition")).toBe('attachment; filename="brisa-contas-a-pagar-2026-10-a-2026-12.pdf"');
    const pdf = await PDFDocument.load(await resposta.arrayBuffer(), { updateMetadata: false });
    expect(pdf.getTitle()).toContain("Contas a pagar");
    expect(pdf.getProducer()).toBe("Tescod");
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    for (const pagina of pdf.getPages()) {
      const imagens = pagina.node.Resources()?.lookup(PDFName.of("XObject"), PDFDict);
      expect(imagens?.keys().length).toBeGreaterThan(0);
    }
  });

  it("baixa todas as competências a receber em Excel com filtros, marca e valores numéricos", async () => {
    const aba = await baixarExcel("tipo=receber&todas=1", "contas-a-receber");
    expect(mocks.contas).toHaveBeenCalledWith("RECEBER", [], expect.any(URLSearchParams));
    expect(aba.getCell("A2").value).toContain("Todas as competências");
    expect(aba.autoFilter).toBe("A7:K8");
    expect(aba.getImages()).toHaveLength(1);
    expect(aba.getCell("A8").value).toBe("0123");
    expect(aba.getCell("J7").value).toBe("Recebido");
    expect(aba.getCell("J8").value).toBe(75.21);
    expect(aba.getCell("K8").value).toBe(29.79);
  });

  it("leva a abertura e o saldo posterior ao movimento ao arquivo de fluxo da conta e mês escolhidos", async () => {
    mocks.acesso.mockResolvedValue({ ...financeiro, perfil: "ADMINISTRADOR" });
    const aba = await baixarExcel("tipo=fluxo&mes=2026-10&conta=w-1", "fluxo-2026-10-01-a-2026-10-31");
    expect(mocks.fluxo).toHaveBeenCalledWith(fluxo.janela);
    expect(aba.getCell("A2").value).toContain("Banco sintético");
    expect(aba.getCell("A5").value).toBe(100);
    expect(aba.getCell("I8").value).toBe(-25.1);
    expect(aba.getCell("J8").value).toBe(74.9);
    expect(aba.getCell("I5").value).toBe(74.9);
  });
});
