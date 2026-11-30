// O organograma de cada projeto é o próprio app Organograma (Apps/Organograma/organograma.html),
// servido pela Central com ajustes no arquivo (o original não é alterado no disco):
// - os dados vêm da equipe do projeto (o localStorage dele é trocado por um calço que lê e grava aqui);
// - as molduras (GRUPOS_VISUAIS) viram as divisões das pessoas: Engenharia, Implantação e as da empresa;
// - a faixa de cima do cartão mostra o cargo (no app, o grupo ou o papel);
// - o que não serve (custos, Futuro, Comparar, Carteira...) fica escondido: só a hierarquia.
// O que o usuário mexe lá volta para Projeto.equipe, que a ata, o report e as cobranças usam.

import fs from "node:fs"
import { ARQ_ORGANOGRAMA } from "./pessoas-importar.mjs"

import { divisoesPadrao } from "./divisoes.mjs"
import { obterConfig } from "./config.mjs"
export const ID_RAIZ_PROJETO = "projeto-raiz"
const chave = s => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim()
// divisões da empresa: sigla, traço longo (U+2013) e o nome, como nas divisões gravadas
const TRACO = String.fromCharCode(0x2013)
const divisaoDaEmpresa = nome => `${obterConfig().empresa.sigla} ${TRACO} ${nome}`
/** Empresas cujas pessoas, sem outra pista, ficam na Engenharia: a empresa, a contratada, PJ e pessoas.empresasEngenharia. */
const empresasEngenharia = () => {
  const c = obterConfig()
  return [c.empresa.sigla, c.contratada.nome, "PJ", ...(c.pessoas.empresasEngenharia ?? [])].map(e => e.toUpperCase())
}

/** A divisão da pessoa: a do cadastro; sem ela, a sugerida (mesma regra de sugerirDivisao em src/lib/pessoas.ts). */
export function divisaoDaPessoa(p = {}) {
  if (p.divisao) return p.divisao
  const cargo = chave(p.cargo), empresa = String(p.empresa ?? "").toUpperCase()
  if (p.area === "Operação") return divisaoDaEmpresa("Área")
  if (p.area === "Manutenção") return divisaoDaEmpresa("Manutenção")
  if (p.area === "Suprimentos" || /compra|suprimento/.test(cargo)) return divisaoDaEmpresa("Suprimentos")
  if (p.area === "Segurança" || /implant|supervisor|seguranca|obra|andaime|meio ambiente|materiais|campo/.test(cargo)) return "Implantação"
  if (empresasEngenharia().includes(empresa)) return "Engenharia"
  return undefined
}

/** Papel do Organograma (dá a cor da faixa do cartão) pela função e pela divisão. */
export function papelDaFuncao(funcao = "", divisao = "Engenharia") {
  const f = chave(funcao)
  if (String(divisao).startsWith(`${obterConfig().empresa.sigla} ${TRACO}`) || /cliente/.test(f)) return "apoio"
  if (divisao === "Implantação") return "implantacao"
  if (/consultor|coordenador do projeto/.test(f)) return "consultor"
  if (/coordenador/.test(f)) return "coordenacao"
  if (/planejamento/.test(f)) return "planejamento"
  if (/projetista/.test(f)) return "projetista"
  if (/documenta|materiais|administr/.test(f)) return "administrativo"
  return "apoio"
}

/**
 * Equipe do projeto → dados do Organograma (uma raiz só, como ele exige) e as molduras das divisões
 * (a lista editável da tela Pessoas, na ordem dela).
 * Raiz: o consultor (coordenador do projeto) do topo; sem ele, o primeiro do topo; sem ninguém, um
 * cartão com o nome do projeto. Quem responde direto à raiz abre a moldura da sua divisão.
 */
export function paraOrganograma(projeto, cadastro, divisoes = divisoesPadrao()) {
  const sigla = obterConfig().empresa.sigla
  const porId = new Map(cadastro.map(p => [p.id, p]))
  const equipe = (projeto.equipe ?? []).filter(m => porId.has(m.pessoaId))
  const ids = new Set(equipe.map(m => m.pessoaId))
  const ajustes = projeto.organogramaAjustes ?? {}
  const topo = m => !m.reportaA || !ids.has(m.reportaA) || m.reportaA === m.pessoaId
  const doTopo = equipe.filter(topo)
  const raizMembro = doTopo.find(m => /consultor|coordenador do projeto/.test(chave(m.funcao))) ?? doTopo[0]
  const raizId = raizMembro?.pessoaId ?? ID_RAIZ_PROJETO
  const pessoas = []
  if (!raizMembro) pessoas.push({ id: ID_RAIZ_PROJETO, nome: projeto.nome, cargo: projeto.pep ? `Projeto ${projeto.pep}` : "Projeto", reportaA: null, empresa: sigla, papel: "gerencia" })
  for (const m of equipe) {
    const p = porId.get(m.pessoaId)
    pessoas.push({
      id: m.pessoaId, nome: p.nome, cargo: m.funcao || p.cargo || "",
      reportaA: m.pessoaId === raizId ? null : topo(m) ? raizId : m.reportaA,
      empresa: p.empresa || sigla, papel: papelDaFuncao(m.funcao || p.cargo, divisaoDaPessoa(p)),
      ...(ajustes[m.pessoaId] ?? {}),
    })
  }
  // molduras: quem responde direto à raiz, pela divisão do cadastro (cada um abre a moldura da sua)
  const daRaiz = new Set(pessoas.filter(x => x.reportaA === raizId).map(x => x.id))
  const grupos = divisoes.map(d => ({ titulo: d, raizes: equipe.filter(m => daRaiz.has(m.pessoaId) && divisaoDaPessoa(porId.get(m.pessoaId)) === d).map(m => m.pessoaId) }))
    .filter(g => g.raizes.length)
  return { dados: { versao: new Date().toISOString().slice(0, 10), titulo: `Equipe – ${projeto.nome}`, carteira: [], pessoas }, grupos }
}

/** Campos de posição/visual que o Organograma guarda em cada pessoa e que a Central preserva. */
const CAMPOS_AJUSTE = ["ajuste", "ordemManual", "observacao", "deslocarAbaixoDe", "vinculos"]

/**
 * Dados do Organograma (o que o usuário editou) → equipe do projeto ({ pessoaId, funcao, reportaA }).
 * Pessoa nova (id que o cadastro não tem) é achada pelo nome no cadastro ou vai para "novas" (o
 * servidor cria e troca o id), com a divisão do "grupo" (se for o nome de uma divisão) ou a do chefe.
 */
export function deOrganograma(org, projeto, cadastro, divisoes = divisoesPadrao()) {
  const lista = Array.isArray(org?.pessoas) ? org.pessoas : []
  const porId = new Map(cadastro.map(p => [p.id, p]))
  const porNome = new Map(cadastro.map(p => [chave(p.nome), p]))
  const ehRaizProjeto = id => id === ID_RAIZ_PROJETO
  const ids = new Map(), novas = [], atualizar = []
  for (const p of lista) {
    if (ehRaizProjeto(p.id)) continue
    const ja = porId.get(p.id) ?? porNome.get(chave(p.nome))
    if (ja) {
      ids.set(p.id, ja.id)
      const muda = {}
      if (p.nome && p.nome.trim() && p.nome.trim() !== ja.nome) muda.nome = p.nome.trim()
      if (p.empresa && p.empresa !== ja.empresa) muda.empresa = p.empresa
      if (Object.keys(muda).length) atualizar.push({ id: ja.id, ...muda })
    } else ids.set(p.id, `novo:${p.id}`)
  }
  // divisão de quem é novo: o grupo com o nome de uma divisão, senão a do chefe (subindo até achar)
  const doOrg = new Map(lista.map(p => [p.id, p]))
  const divisaoNova = (p, visto = new Set()) => {
    const doGrupo = divisoes.find(d => chave(d) === chave(p.grupo) || chave(d).endsWith(`– ${chave(p.grupo)}`))
    if (doGrupo) return doGrupo
    const chefe = doOrg.get(p.reportaA)
    if (!chefe || visto.has(chefe.id)) return undefined
    visto.add(chefe.id)
    const doCadastro = porId.get(ids.get(chefe.id))
    return doCadastro ? divisaoDaPessoa(doCadastro) : divisaoNova(chefe, visto)
  }
  for (const p of lista) {
    if (ehRaizProjeto(p.id) || !String(ids.get(p.id)).startsWith("novo:")) continue
    const divisao = divisaoNova(p)
    novas.push({ tmp: ids.get(p.id), nome: String(p.nome ?? "").trim() || "Sem nome", empresa: p.empresa || undefined, ...(divisao ? { divisao } : {}) })
  }
  const equipe = [], ajustes = {}
  for (const p of lista) {
    if (ehRaizProjeto(p.id)) continue
    const id = ids.get(p.id), chefe = p.reportaA
    // a mesma pessoa duas vezes (adicionada de novo no Organograma com outro id): vale a primeira
    if (equipe.some(m => m.pessoaId === id)) continue
    const reportaA = chefe && !ehRaizProjeto(chefe) && ids.has(chefe) ? ids.get(chefe) : undefined
    equipe.push({ pessoaId: id, ...(p.cargo?.trim() ? { funcao: p.cargo.trim() } : {}), ...(reportaA ? { reportaA } : {}) })
    const extra = Object.fromEntries(CAMPOS_AJUSTE.filter(k => p[k] !== undefined && p[k] !== null && p[k] !== false).map(k => [k, p[k]]))
    if (Object.keys(extra).length) ajustes[id] = extra
  }
  return { equipe, ajustes, novas, atualizar }
}

const escScript = s => JSON.stringify(s).replace(/</g, "\\u003c")

/**
 * Na Central o Organograma é só a visão da hierarquia: sem cenário Futuro/Comparar, sem custos
 * (botão, aba Totais, campo e aviso do formulário), sem dashboard, carteira, restaurar e CSV.
 */
const ESTILO_SO_HIERARQUIA = `<style>
  #btn-ver-futuro, #btn-comparar, #btn-dashboard, #btn-custos, #btn-carteira, #btn-restaurar, #btn-importar-csv,
  #painel-abas [data-aba="totais"], #secao-totais, #custos-view,
  label:has(+ #f-custo), #f-custo, [id^="aviso-custo-"] { display: none !important; }
</style>`

/** A faixa de cima do cartão mostra o cargo (no app original: o grupo ou o papel). */
function faixaComCargo(html) {
  const antes = "return pessoa.grupo || ROTULOS_PAPEL[pessoa.papel] || pessoa.papel;"
  if (!html.includes(antes)) throw new Error("O organograma.html mudou: não achei o rótulo da faixa do cartão (rotuloCabecalho).")
  return html.replace(antes, "return pessoa.cargo || pessoa.grupo || ROTULOS_PAPEL[pessoa.papel] || pessoa.papel;")
}

/**
 * Botão "Reorganizar" na barra do Organograma (ao lado de "Ajustar"): tira os ajustes manuais dos
 * cartões e o layout automático do app realinha tudo (dá para desfazer com ↶). No projeto também
 * tira a ordem manual e o "deslocar abaixo de"; no geral só os empurrões (o desenho das molduras dele fica).
 */
function comBotaoReorganizar(html, { tudo }) {
  const ancora = /(<button id="btn-ajustar"[^>]*>[^<]*<\/button>)/
  if (!ancora.test(html)) throw new Error("O organograma.html mudou: não achei o botão Ajustar.")
  const campos = tudo ? ["ajuste", "ordemManual", "deslocarAbaixoDe"] : ["ajuste"]
  const script = `<script>
/* Central de Projetos: Reorganizar = cartões de volta ao alinhamento automático */
document.getElementById("btn-reorganizar").addEventListener("click", function () {
  var CAMPOS = ${JSON.stringify(campos)};
  var pessoas = containerAtivo().atual.pessoas;
  var mexidas = pessoas.filter(function (p) { return CAMPOS.some(function (k) { return p[k] }) }).length;
  if (!mexidas) { mostrarToast("Já está tudo alinhado."); ajustarTela(); return; }
  var novas = pessoas.map(function (p) { var c = Object.assign({}, p); CAMPOS.forEach(function (k) { delete c[k] }); return c; });
  if (aplicarNovosDados(novas)) { mostrarToast("Organograma reorganizado (" + mexidas + " cartão(ões) realinhados)", { desfazer: true }); ajustarTela(); }
});
</script>
`
  const i = html.lastIndexOf("</body>")
  const comBotao = html.replace(ancora, `$1<button id="btn-reorganizar" title="Alinhar todas as caixinhas no automático (tira os empurrões manuais)" style="width:auto;padding:0 10px;font-size:11px;">Reorganizar</button>`)
  const j = comBotao.lastIndexOf("</body>")
  return i < 0 ? comBotao + script : comBotao.slice(0, j) + script + comBotao.slice(j)
}

/** O Organograma geral da engenharia (o arquivo como está), só com a hierarquia e o cargo na faixa (tela Pessoas). */
export function paginaGeral(html = fs.readFileSync(ARQ_ORGANOGRAMA, "utf8")) {
  const out = comBotaoReorganizar(faixaComCargo(html), { tudo: false })
  const i = out.indexOf("</head>")
  return i < 0 ? ESTILO_SO_HIERARQUIA + out : out.slice(0, i) + ESTILO_SO_HIERARQUIA + "\n" + out.slice(i)
}

/** A página do Organograma para o projeto: o arquivo original com o calço de dados, as molduras e o CSS. */
export function paginaOrganograma({ projetoId, dados, grupos, html = fs.readFileSync(ARQ_ORGANOGRAMA, "utf8") }) {
  const ini = html.indexOf("const GRUPOS_VISUAIS = [")
  const fim = ini >= 0 ? html.indexOf("];", ini) : -1
  if (ini < 0 || fim < 0) throw new Error("O organograma.html mudou: não achei GRUPOS_VISUAIS.")
  let out = comBotaoReorganizar(faixaComCargo(html.slice(0, ini) + `const GRUPOS_VISUAIS = ${escScript(grupos)};` + html.slice(fim + 2)), { tudo: true })
  const calco = `<script>
/* Central de Projetos: os dados deste organograma são a equipe do projeto ${projetoId}.
   Ler o "localStorage" do organograma devolve a equipe; gravar manda para a Central. */
(function () {
  var DADOS = ${escScript(dados)}, ID = ${escScript(projetoId)};
  var ehDados = function (k) { return /^organograma-[a-z0-9]+-(atual-)?b\\d+$/.test(k) };
  var ler = Storage.prototype.getItem, gravar = Storage.prototype.setItem;
  var ultimo = JSON.stringify(DADOS), timer = null;
  Storage.prototype.getItem = function (k) { return ehDados(k) ? JSON.stringify(DADOS) : ler.call(this, k) };
  Storage.prototype.setItem = function (k, v) {
    if (!ehDados(k)) return gravar.call(this, k, v);
    if (!/-atual-/.test(k) || v === ultimo) return;
    ultimo = v; clearTimeout(timer);
    timer = setTimeout(function () {
      fetch("/api/projetos/" + encodeURIComponent(ID) + "/organograma", { method: "PUT", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: v })
        .then(function (r) { return r.json() })
        .then(function (r) { parent.postMessage({ tipo: "organograma-salvo", ok: !r.erro, erro: r.erro }, location.origin) })
        .catch(function (e) { parent.postMessage({ tipo: "organograma-salvo", ok: false, erro: String(e) }, location.origin) });
    }, 700);
  };
})();
</script>
${ESTILO_SO_HIERARQUIA}
`
  const i = out.indexOf("<script>")
  if (i < 0) throw new Error("O organograma.html mudou: não achei o <script>.")
  out = out.slice(0, i) + calco + out.slice(i)
  return out.replace(/<title>[^<]*<\/title>/, `<title>${String(dados.titulo).replace(/[<>&]/g, "")}</title>`)
}
