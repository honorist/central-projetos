import { describe, expect, it } from "vitest"
import { enderecoDeEscuta, ehLoopback, hostsAceitos, origemPermitida } from "./origem.mjs"

const pedido = (origin) => ({ headers: origin === undefined ? {} : { origin } })

describe("origem dos pedidos (Host e Origin) e endereço de escuta", () => {
  it("sem variáveis: só os nomes locais, escuta em 127.0.0.1 (como sempre)", () => {
    const hosts = hostsAceitos({})
    expect([...hosts].sort()).toEqual(["127.0.0.1", "[::1]", "localhost"])
    expect(enderecoDeEscuta({})).toBe("127.0.0.1")
    expect(origemPermitida(pedido(), new URL("http://localhost:4310/"), hosts)).toBe(true)
    expect(origemPermitida(pedido(), new URL("http://central.exemplo.app/"), hosts)).toBe(false)
  })

  it("CENTRAL_HOSTS soma nomes aceitos no Host e no Origin; o resto continua recusado", () => {
    const hosts = hostsAceitos({ CENTRAL_HOSTS: " Central.Exemplo.app , outro.exemplo.app,," })
    expect(hosts.has("central.exemplo.app")).toBe(true)
    expect(hosts.has("outro.exemplo.app")).toBe(true)
    expect(hosts.has("")).toBe(false)
    const url = new URL("http://central.exemplo.app/api/versoes")
    expect(origemPermitida(pedido(), url, hosts)).toBe(true)
    expect(origemPermitida(pedido("https://central.exemplo.app"), url, hosts)).toBe(true)
    expect(origemPermitida(pedido("https://site-de-fora.exemplo"), url, hosts)).toBe(false)
    expect(origemPermitida(pedido("lixo"), url, hosts)).toBe(false)
    expect(origemPermitida(pedido(), new URL("http://site-de-fora.exemplo/"), hosts)).toBe(false)
  })

  it("CENTRAL_HOST muda o endereço de escuta; a segunda escuta em ::1 só vale com loopback", () => {
    expect(enderecoDeEscuta({ CENTRAL_HOST: "0.0.0.0" })).toBe("0.0.0.0")
    expect(enderecoDeEscuta({ CENTRAL_HOST: " " })).toBe("127.0.0.1")
    expect(ehLoopback("127.0.0.1")).toBe(true)
    expect(ehLoopback("localhost")).toBe(true)
    expect(ehLoopback("::1")).toBe(true)
    expect(ehLoopback("0.0.0.0")).toBe(false)
    expect(ehLoopback("::")).toBe(false)
  })
})

describe("CENTRAL_HOSTS normalizado e Origin no servidor exposto", () => {
  it("tira esquema, porta, caminho e ponto final; minúsculas; avisa os malformados", async () => {
    const { lerHosts } = await import("./origem.mjs")
    const r = lerHosts({ CENTRAL_HOSTS: "https://Central.Exemplo.app:443/, outro.exemplo.app., http://terceiro.exemplo.app:8080, a b, @@, https://" })
    expect([...r.extras].sort()).toEqual(["central.exemplo.app", "outro.exemplo.app", "terceiro.exemplo.app"])
    expect(r.invalidos).toEqual(["a b", "@@", "https://"])
    expect(hostsAceitos({ CENTRAL_HOSTS: "https://Central.Exemplo.app:443/" }).has("central.exemplo.app")).toBe(true)
  })

  it("Host com ponto final também confere", () => {
    const hosts = hostsAceitos({ CENTRAL_HOSTS: "central.exemplo.app" })
    expect(origemPermitida(pedido(), new URL("http://central.exemplo.app./"), hosts)).toBe(true)
  })

  it("escutando fora do loopback, Origin só do domínio público (localhost não vale)", async () => {
    const { origensAceitas } = await import("./origem.mjs")
    const env = { CENTRAL_HOST: "0.0.0.0", CENTRAL_HOSTS: "central.exemplo.app" }
    const hosts = hostsAceitos(env), origens = origensAceitas(env)
    const url = new URL("http://central.exemplo.app/api/versoes")
    expect(origemPermitida(pedido("https://central.exemplo.app"), url, hosts, origens)).toBe(true)
    expect(origemPermitida(pedido("http://localhost:4310"), url, hosts, origens)).toBe(false)
    expect(origemPermitida(pedido("http://127.0.0.1:4310"), url, hosts, origens)).toBe(false)
    // no PC (loopback) o Origin local continua valendo
    const pc = { CENTRAL_HOSTS: "central.exemplo.app" }
    expect(origemPermitida(pedido("http://localhost:4310"), new URL("http://localhost:4310/"), hostsAceitos(pc), origensAceitas(pc))).toBe(true)
  })
})
