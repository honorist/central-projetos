import { describe, expect, it } from "vitest"
import { LIMITE_URL, abrirOutlookWeb, linkComposicao } from "./outlookWeb"

const BASE = "https://outlook.office.com/mail/deeplink/compose"
const params = (url: string) => new URL(url).searchParams

describe("linkComposicao monta o link do Outlook na web (só abre a janela de escrever; nada é enviado)", () => {
  it("monta_to_cc_subject_body_codificados", () => {
    const texto = "Olá, prezados.\n\nSegue a relação de pendências: ação, revisão e aprovação.\nAtenciosamente"
    const { url, semCorpo } = linkComposicao({
      para: " ana@exemplo.com ; bruno@exemplo.com;; ", cc: "carla@exemplo.com", assunto: "Cobrança & revisão: Projeto Ômega", texto,
    })
    expect(semCorpo).toBe(false)
    expect(url.startsWith(`${BASE}?`)).toBe(true)
    const p = params(url)
    expect(p.get("to")).toBe("ana@exemplo.com;bruno@exemplo.com")
    expect(p.get("cc")).toBe("carla@exemplo.com")
    // acentos, & e quebras de linha voltam iguais
    expect(p.get("subject")).toBe("Cobrança & revisão: Projeto Ômega")
    expect(p.get("body")).toBe(texto)
    // espaço vai como %20 (não +), e nada sai cru no endereço
    expect(url).not.toMatch(/[ +\nçÔ]/)
  })

  it("sem_cc_nao_poe_cc", () => {
    const { url } = linkComposicao({ para: "ana@exemplo.com", cc: "  ", assunto: "Assunto", texto: "Corpo" })
    const p = params(url)
    expect(p.has("cc")).toBe(false)
    expect([...p.keys()]).toEqual(["to", "subject", "body"])
    // sem para e sem texto: só o assunto
    const so = params(linkComposicao({ assunto: "Assunto", texto: "" }).url)
    expect([...so.keys()]).toEqual(["subject"])
  })

  it("texto_longo_sai_sem_corpo", () => {
    const longo = "Pendência de revisão do documento técnico.\n".repeat(400)
    const r = linkComposicao({ para: "ana@exemplo.com", assunto: "Cobrança", texto: longo })
    expect(r.semCorpo).toBe(true)
    expect(r.url.length).toBeLessThanOrEqual(LIMITE_URL)
    expect(params(r.url).has("body")).toBe(false)
    expect(params(r.url).get("subject")).toBe("Cobrança")
  })

  it("no limite exato fica com o corpo; um caractere a mais tira", () => {
    const LIMITE = 7000
    expect(LIMITE_URL).toBe(LIMITE)
    const sem = linkComposicao({ assunto: "A", texto: "" }).url
    // cada "x" ocupa 1 caractere no link; "&body=" ocupa 6
    const cabe = "x".repeat(LIMITE - sem.length - "&body=".length)
    const r = linkComposicao({ assunto: "A", texto: cabe })
    expect(r.url.length).toBe(LIMITE)
    expect(r.semCorpo).toBe(false)
    const passa = linkComposicao({ assunto: "A", texto: cabe + "x" })
    expect(passa.semCorpo).toBe(true)
    expect(passa.url).toBe(sem)
  })
})

describe("linkComposicao: assunto em uma linha", () => {
  it("quebras de linha no assunto viram espaço", () => {
    const p = params(linkComposicao({ assunto: "Cobrança\r\nProjeto\nÔmega", texto: "x" }).url)
    expect(p.get("subject")).toBe("Cobrança Projeto Ômega")
  })
})

describe("abrirOutlookWeb abre o link antes de copiar e registra uma vez", () => {
  const longo = "Pendência de revisão do documento técnico.\n".repeat(400)
  function fakes(copia: () => Promise<void>) {
    const passos: string[] = []
    return {
      passos,
      f: {
        abrir: (url: string) => { passos.push(`abrir ${url.length <= LIMITE_URL}`) },
        copiar: () => { passos.push("copiar"); return copia() },
        registrar: () => { passos.push("registrar") },
        avisar: (copiou: boolean) => { passos.push(`avisar ${copiou}`) },
      },
    }
  }

  it("texto curto: abre e registra, sem copiar nem avisar", async () => {
    const { passos, f } = fakes(async () => {})
    await abrirOutlookWeb({ assunto: "A", texto: "curto" }, f)
    expect(passos).toEqual(["abrir true", "registrar"])
  })

  it("texto longo: abre primeiro (sem esperar a cópia), registra, copia e avisa", async () => {
    const { passos, f } = fakes(async () => {})
    const p = abrirOutlookWeb({ assunto: "A", texto: longo }, f)
    // dentro do clique, antes de qualquer await
    expect(passos.slice(0, 2)).toEqual(["abrir true", "registrar"])
    await p
    expect(passos).toEqual(["abrir true", "registrar", "copiar", "avisar true"])
  })

  it("cópia recusada: o link já abriu, registra uma vez e avisa a falha", async () => {
    const { passos, f } = fakes(async () => { throw new Error("sem permissão") })
    await expect(abrirOutlookWeb({ assunto: "A", texto: longo }, f)).resolves.toBeUndefined()
    expect(passos).toEqual(["abrir true", "registrar", "copiar", "avisar false"])
  })
})
