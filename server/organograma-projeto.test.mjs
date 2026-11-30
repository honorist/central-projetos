import { describe, expect, it } from "vitest"
import { ID_RAIZ_PROJETO, deOrganograma, divisaoDaPessoa, paginaGeral, paginaOrganograma, paraOrganograma } from "./organograma-projeto.mjs"

const P = (id, nome, empresa, divisao) => ({ id, nome, empresa, ...(divisao ? { divisao } : {}) })
const cadastro = [P("a", "Ana Lima", "EMPX", "Engenharia"), P("b", "Bruno Reis", "TAUMONTAGENS", "Implantação"), P("c", "Carla Dias", "Contratada Exemplo", "Engenharia"), P("d", "Davi Melo", "EMPX", "EMPX – Área")]
const M = (pessoaId, funcao, reportaA) => ({ pessoaId, ...(funcao ? { funcao } : {}), ...(reportaA ? { reportaA } : {}) })
const projeto = { id: "p_1", nome: "NR20", pep: "504-M.99.9.00008", equipe: [
  M("a", "Consultor (coordenador do projeto)"), M("b", "Líder de Implantação", "a"), M("c", "Projetista", "a"), M("d", "Cliente interno – Operação"),
], organogramaAjustes: { b: { ajuste: { dx: 8, dy: 0 } } } }
const HTML = `<html><head><title>Org</title></head><body><div class="toolbar"><button id="btn-ajustar" title="Ajustar à tela">Ajustar</button></div><script>const GRUPOS_VISUAIS = [\n { titulo: 'X', raizes: ['y'] }\n];\nfunction rotuloCabecalho(pessoa) {\n  return pessoa.grupo || ROTULOS_PAPEL[pessoa.papel] || pessoa.papel;\n}\nconst outro = 1</script></body></html>`

describe("organograma do projeto = o app Organograma com a equipe", () => {
  it("equipe → Organograma: consultor na raiz (uma só), molduras pelas divisões do cadastro, ajustes preservados", () => {
    const { dados, grupos } = paraOrganograma(projeto, cadastro)
    expect(dados.pessoas.filter(p => p.reportaA === null).map(p => p.id)).toEqual(["a"])
    expect(dados.pessoas.find(p => p.id === "d")).toMatchObject({ reportaA: "a", cargo: "Cliente interno – Operação", papel: "apoio" })
    expect(dados.pessoas.find(p => p.id === "b")).toMatchObject({ reportaA: "a", papel: "implantacao", ajuste: { dx: 8, dy: 0 } })
    expect(grupos).toEqual([{ titulo: "Engenharia", raizes: ["c"] }, { titulo: "Implantação", raizes: ["b"] }, { titulo: "EMPX – Área", raizes: ["d"] }])
  })
  it("sem equipe: um cartão do projeto na raiz; divisão sugerida para quem não tem", () => {
    const { dados, grupos } = paraOrganograma({ id: "p_2", nome: "Vazio" }, cadastro)
    expect(dados.pessoas).toEqual([expect.objectContaining({ id: ID_RAIZ_PROJETO, nome: "Vazio", reportaA: null })])
    expect(grupos).toEqual([])
    expect(divisaoDaPessoa({ cargo: "Supervisor de projetos", empresa: "TAUMONTAGENS" })).toBe("Implantação")
    expect(divisaoDaPessoa({ cargo: "Especialista de compras", empresa: "EMPX" })).toBe("EMPX – Suprimentos")
  })
  it("Organograma editado → equipe (função e chefe); pessoa nova vai para o cadastro com a divisão do chefe ou do grupo", () => {
    const { dados } = paraOrganograma(projeto, cadastro)
    const editado = { ...dados, pessoas: [
      ...dados.pessoas.map(p => (p.id === "c" ? { ...p, reportaA: "d" } : p)),
      { id: "eva-nova", nome: "Eva Nova", cargo: "Técnico de Segurança do Trabalho", reportaA: "b", empresa: "TAUMONTAGENS" },
      { id: "rui-novo", nome: "Rui Novo", cargo: "Comprador", reportaA: "a", empresa: "EMPX", grupo: "Suprimentos" },
      { id: "x", nome: "carla dias", cargo: "Projetista", reportaA: "b", empresa: "Contratada Exemplo" }, // id novo, mas o nome já está no cadastro
    ] }
    const r = deOrganograma(editado, projeto, cadastro)
    const de = id => r.equipe.find(m => m.pessoaId === id)
    expect(de("a")).toEqual({ pessoaId: "a", funcao: "Consultor (coordenador do projeto)" })
    expect(de("c")).toEqual({ pessoaId: "c", funcao: "Projetista", reportaA: "d" })
    expect(r.equipe.filter(m => m.pessoaId === "c")).toHaveLength(1) // a "carla dias" repetida não duplica
    expect(r.novas).toEqual([
      { tmp: "novo:eva-nova", nome: "Eva Nova", empresa: "TAUMONTAGENS", divisao: "Implantação" },
      { tmp: "novo:rui-novo", nome: "Rui Novo", empresa: "EMPX", divisao: "EMPX – Suprimentos" },
    ])
    expect(r.ajustes.b).toEqual({ ajuste: { dx: 8, dy: 0 } })
  })
  it("a página: calço antes do script, molduras trocadas, cargo na faixa do cartão e só a hierarquia", () => {
    const { dados, grupos } = paraOrganograma(projeto, cadastro)
    const out = paginaOrganograma({ projetoId: "p_1", dados, grupos, html: HTML })
    expect(out.indexOf("Storage.prototype.getItem")).toBeLessThan(out.indexOf("const GRUPOS_VISUAIS"))
    expect(out).toContain(`const GRUPOS_VISUAIS = [{"titulo":"Engenharia","raizes":["c"]}`)
    expect(out).toContain("return pessoa.cargo || pessoa.grupo || ROTULOS_PAPEL")
    expect(out).toContain("#secao-totais")
    expect(out).toContain("<title>Equipe – NR20</title>")
    expect(paginaGeral(HTML)).toContain("return pessoa.cargo || pessoa.grupo")
    // botão Reorganizar ao lado do Ajustar; no projeto tira também a ordem manual, no geral só os empurrões
    expect(out).toContain('>Ajustar</button><button id="btn-reorganizar"')
    expect(out).toContain('["ajuste","ordemManual","deslocarAbaixoDe"]')
    expect(paginaGeral(HTML)).toContain('var CAMPOS = ["ajuste"]')
    expect(() => paginaOrganograma({ projetoId: "p_1", dados, grupos, html: "<html></html>" })).toThrow(/GRUPOS_VISUAIS/)
  })
})
