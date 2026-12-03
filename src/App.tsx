import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { AlertTriangle, ChartColumn, ShieldAlert, Check, CheckSquare, Loader2, ClipboardList, FileText, FolderKanban, HardHat, Lightbulb, Moon, Network, PlugZap, Presentation, Rows3, Rows4, Search, Settings2, Sun, Sunrise, TreePine, UsersRound, Wallet, WifiOff, Workflow, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ErroDaAba } from "@/components/ErroDaAba"
import { Carregando } from "@/components/comum"
import { abaPreguicosa } from "@/lib/abaPreguicosa"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { ir, lembrarRolagem, useRota } from "@/lib/rota"
import { BotaoAtualizarTudo } from "@/components/Atualizar"
import { BuscaGlobal } from "@/components/BuscaGlobal"
import { BarraAbas } from "@/components/BarraAbas"
import { MenuCelular } from "@/components/MenuCelular"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { SinoNovidades } from "@/components/Novidades"
import { useAvisosWindows } from "@/lib/useAvisosWindows"
import { FOLGA_RODADA_MIN, dadoAtrasado, rodadaPrevista } from "@/lib/rodada"
import { usePolling } from "@/lib/usePolling"
import { estudoDestaque, janelaGestaoFel } from "@/lib/gestaoFel"
import { painelDaRota } from "@/lib/links"
import { subirFavoritosLocais } from "@/lib/favoritos"
import type { Fonte } from "@/lib/tipos"
import { AvisoSessao } from "@/components/AvisoSessao"
import { TelaLogin, MolduraAcesso, ErroAcesso } from "@/components/acesso/TelaLogin"
import { TrocarSenhaObrigatoria } from "@/components/acesso/TrocarSenha"
import { MenuUsuario } from "@/components/acesso/MenuUsuario"
import { acessoEu, ErroSemLogin, ErroTrocarSenha, lerConfigPublica } from "@/lib/api"
import { definirConfigPublica, nomesFonte, rotulo } from "@/lib/configPublica"
import { abaLiberada, primeiraAbaLiberada, type Usuario } from "@/lib/acesso"

// cada aba carrega na primeira vez que é aberta: a Central abre mais rápido
const ProjetosView = abaPreguicosa(() => import("@/components/ProjetosView").then(m => ({ default: m.ProjetosView })))
const ProjetoPagina = abaPreguicosa(() => import("@/components/ProjetoPagina").then(m => ({ default: m.ProjetoPagina })))
const TarefasView = abaPreguicosa(() => import("@/components/TarefasView").then(m => ({ default: m.TarefasView })))
const PainelRcDaRota = abaPreguicosa(() => import("@/components/PainelRc").then(m => ({ default: m.PainelRcDaRota })))
const PainelPessoa = abaPreguicosa(() => import("@/components/PainelPessoa").then(m => ({ default: m.PainelPessoa })))
const EmailDaRota = abaPreguicosa(() => import("@/components/AgendaEmails").then(m => ({ default: m.EmailDaRota })))
const PainelPedido = abaPreguicosa(() => import("@/components/PainelPedido").then(m => ({ default: m.PainelPedido })))
const EstudosView = abaPreguicosa(() => import("@/components/EstudosView").then(m => ({ default: m.EstudosView })))
const DocumentosView = abaPreguicosa(() => import("@/components/DocumentosView").then(m => ({ default: m.DocumentosView })))
const StatusEngenhariaView = abaPreguicosa(() => import("@/components/StatusEngenhariaView").then(m => ({ default: m.StatusEngenhariaView })))
const ProgramacaoView = abaPreguicosa(() => import("@/components/ProgramacaoView").then(m => ({ default: m.ProgramacaoView })))
const ZeevView = abaPreguicosa(() => import("@/components/ZeevView").then(m => ({ default: m.ZeevView })))
const HojeView = abaPreguicosa(() => import("@/components/Paineis").then(m => ({ default: m.HojeView })))
const FinanceiroView = abaPreguicosa(() => import("@/components/FinanceiroView").then(m => ({ default: m.FinanceiroView })))
const DemandasView = abaPreguicosa(() => import("@/components/DemandasView").then(m => ({ default: m.DemandasView })))
const TerceirosView = abaPreguicosa(() => import("@/components/TerceirosView").then(m => ({ default: m.TerceirosView })))
const IntegracoesView = abaPreguicosa(() => import("@/components/Paineis").then(m => ({ default: m.IntegracoesView })))
const ReunioesView = abaPreguicosa(() => import("@/components/ReunioesView").then(m => ({ default: m.ReunioesView })))
const PessoasView = abaPreguicosa(() => import("@/components/PessoasView").then(m => ({ default: m.PessoasView })))
const AppsView = abaPreguicosa(() => import("@/components/AppsProjeto").then(m => ({ default: m.AppsView })))
const ReportsView = abaPreguicosa(() => import("@/components/ReportsView").then(m => ({ default: m.ReportsView })))

// grupo: o menu separa as abas por assunto (um divisor com o nome do grupo), cada aba continua a um clique
const ABAS = [
  { id: "hoje", rotulo: "Hoje", icone: Sunrise, grupo: "Início" },
  { id: "projetos", rotulo: "Projetos", icone: FolderKanban, grupo: "Projetos" },
  { id: "estudos", rotulo: "Estudos", icone: Lightbulb, grupo: "Projetos" },
  // grupos com nomes que dizem o que tem dentro (pedido do usuário, 26/11/2026; antes Engenharia e Geral)
  { id: "documentos", rotulo: "Documentos", icone: FileText, grupo: "Documentos" },
  { id: "status", rotulo: "Status Engenharia", icone: Presentation, grupo: "Documentos" },
  { id: "zeev", rotulo: "Zeev", icone: Workflow, grupo: "Compras e contratos" },
  { id: "financeiro", rotulo: "Financeiro", icone: Wallet, grupo: "Compras e contratos" },
  // Rainbow (era "Terceiros"): pessoas, documentos e contratos de terceiros no Rainbow; a rota continua /terceiros
  { id: "terceiros", rotulo: "Rainbow", icone: HardHat, grupo: "Compras e contratos" },
  // Demandas: Quadro de Notas do contrato fixo de automação (demandas, fila, encerradas), 16/11/2026;
  // o rótulo é o nome do fornecedor das demandas na configuração (abasComNomes)
  { id: "demandas", rotulo: "Demandas", icone: Wrench, grupo: "Compras e contratos" },
  // Equipe com uma aba só: vira botão direto "Alocados <contratada>" (gruposDoMenu)
  { id: "alocados", rotulo: "Alocados", icone: ClipboardList, grupo: "Equipe" },
  { id: "tarefas", rotulo: "Tarefas", icone: CheckSquare, grupo: "Meu dia" },
  { id: "reunioes", rotulo: "Mapa mental", icone: Network, grupo: "Meu dia" },
  { id: "integracoes", rotulo: "Integrações", icone: PlugZap, grupo: "Config" },
  // a Agenda saiu do menu, mas a tela continua: os links "agenda completa" e "ver a Agenda" levam a ela
] as const

// sub-áreas que entram direto no menu do grupo (pedido do usuário, 05/11/2026): Report mensal e Pessoas, de Projetos
const SUB_ABAS_FIXAS = {
  projetos: [{ id: "report", rotulo: "Report mensal", icone: ChartColumn }, { id: "pessoas", rotulo: "Pessoas", icone: UsersRound },
    // APPs (Análise de Problemas Potenciais) de todos os projetos; cada projeto tem a aba APP com as dele (27/11/2026)
    { id: "apps", rotulo: "APPs", icone: ShieldAlert }],
}

/**
 * Sub-abas com o atalho do estudo em destaque (gestaoFel.projeto da configuração): abre a Gestão FEL na mesma
 * janela do botão do estudo (09/11/2026). Montado na hora: a configuração só chega depois do login.
 */
function subAbas() {
  const d = estudoDestaque()
  if (!d) return SUB_ABAS_FIXAS
  return { ...SUB_ABAS_FIXAS, estudos: [{ id: "estudo-destaque", rotulo: `${d.rotulo || d.titulo} (Gestão FEL)`, icone: TreePine, janela: janelaGestaoFel(d.numero, d.titulo) }] }
}

const INTERVALO_MS = 10_000

function useTema() {
  const [escuro, setEscuro] = useState(() => localStorage.getItem("central-tema") === "escuro")
  useEffect(() => {
    document.documentElement.classList.toggle("dark", escuro)
    localStorage.setItem("central-tema", escuro ? "escuro" : "claro")
  }, [escuro])
  return [escuro, () => setEscuro(e => !e)] as const
}

/** Tamanho da letra da Central inteira (tudo é em rem): 85% a 130%, lembrado neste PC. */
function useFonte() {
  const [pct, setPct] = useState(() => Number(localStorage.getItem("central-fonte")) || 100)
  useEffect(() => {
    document.documentElement.style.fontSize = `${pct}%`
    try { localStorage.setItem("central-fonte", String(pct)) } catch { /* só nesta sessão */ }
  }, [pct])
  return [pct, (d: number) => setPct(p => Math.min(130, Math.max(85, p + d)))] as const
}

/** Densidade: compacta aperta tabelas e cartões (classe .compacto no <html>), lembrada neste PC. */
function useDensidade() {
  const [compacto, setCompacto] = useState(() => localStorage.getItem("central-densidade") === "compacta")
  useEffect(() => {
    document.documentElement.classList.toggle("compacto", compacto)
    try { localStorage.setItem("central-densidade", compacto ? "compacta" : "confortavel") } catch { /* só nesta sessão */ }
  }, [compacto])
  const alternar = useCallback(() => setCompacto(c => !c), [])
  return [compacto, alternar] as const
}

// "g" seguido da letra troca de aba (como no Gmail): g h = Hoje, g p = Projetos...
const ATALHO_ABA: Record<string, (typeof ABAS)[number]["id"]> = { h: "hoje", p: "projetos", e: "estudos", d: "documentos", s: "status", a: "alocados", z: "zeev", m: "reunioes", t: "tarefas", f: "financeiro", r: "terceiros", i: "integracoes" }
/** As abas com os nomes da configuração (fornecedor das demandas e contratada dos alocados). */
const abasComNomes = (u?: Usuario) => ABAS.filter(a => abaLiberada(u, a.id)).map(a => (a.id === "demandas" ? { ...a, rotulo: rotulo("demandas") } : a.id === "alocados" ? { ...a, rotulo: rotulo("alocados") } : a))
/** O que a tecla "?" mostra (a mesma lista que o useAtalhos atende). */
const listaAtalhos = (): { grupo: string; itens: [string, string][] }[] => {
  const NOME_ABA = Object.fromEntries(abasComNomes().map(a => [a.id, a.rotulo])) as Record<(typeof ABAS)[number]["id"], string>
  return [
  { grupo: "Em qualquer tela", itens: [["Ctrl+K ou /", "Buscar em tudo (projetos, pessoas, RCs, abas, ações)"], ["J e K", "Andar pelas linhas da lista (Enter abre)"], ["Shift+D", "Densidade compacta ou confortável"], ["?", "Esta lista"]] },
  { grupo: "Trocar de aba: g e depois a letra", itens: Object.entries(ATALHO_ABA).map(([letra, id]) => [`g ${letra}`, NOME_ABA[id]]) },
  { grupo: "Na página do projeto", itens: [["Shift+P", "Modo apresentação (tela cheia para reunião)"], ["← e →", "Passar pelas seções (apresentando, ou com o foco nas abas)"], ["Esc", "Sair do modo apresentação"]] },
  ]
}

/** Atalhos: Ctrl+K ou "/" abre a busca; J e K andam pelas linhas da lista (Enter abre); g+letra troca de aba; Shift+D densidade; ? lista tudo. */
function useAtalhos(abrirBusca: () => void, abrirAjuda: () => void, alternarDensidade: () => void) {
  useEffect(() => {
    let gEm = 0
    const tecla = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement
      const digitando = /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName) || alvo.isContentEditable
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); abrirBusca(); return }
      if (digitando || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("[role=dialog]")) return
      if (e.key === "/") { e.preventDefault(); abrirBusca(); return }
      if (e.key === "?") { e.preventDefault(); abrirAjuda(); return }
      if (e.key === "D" && e.shiftKey) { e.preventDefault(); alternarDensidade(); return }
      if (e.key === "g") { gEm = Date.now(); return }
      if (gEm && Date.now() - gEm < 1500) {
        gEm = 0
        const id = ATALHO_ABA[e.key]
        if (id) { e.preventDefault(); ir(`/${id}`); return }
      }
      if (e.key === "j" || e.key === "k") {
        const linhas = [...document.querySelectorAll<HTMLElement>("[data-linha]")].filter(l => l.offsetParent)
        if (!linhas.length) return
        const i = linhas.indexOf(document.activeElement as HTMLElement)
        const prox = linhas[Math.min(linhas.length - 1, Math.max(0, i < 0 ? 0 : i + (e.key === "j" ? 1 : -1)))]
        prox.focus()
        prox.scrollIntoView({ block: "nearest" })
      }
    }
    window.addEventListener("keydown", tecla)
    return () => window.removeEventListener("keydown", tecla)
  }, [abrirBusca, abrirAjuda, alternarDensidade])
}

/** A tecla "?": a lista de atalhos numa janela (antes era um aviso que sumia em 10 s). */
function DialogoAtalhos({ aberto, onFechar }: { aberto: boolean; onFechar: () => void }) {
  return (
    <Dialog open={aberto} onOpenChange={a => !a && onFechar()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Atalhos do teclado</DialogTitle>
          <DialogDescription>Valem fora dos campos de texto. Esc fecha.</DialogDescription>
        </DialogHeader>
        {listaAtalhos().map(g => (
          <section key={g.grupo}>
            <h3 className="titulo-secao mb-1 text-xs">{g.grupo}</h3>
            <table className="w-full text-sm">
              <tbody>
                {g.itens.map(([tecla, faz]) => (
                  <tr key={tecla} className="border-t first:border-t-0">
                    <td className="w-32 py-1"><kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{tecla}</kbd></td>
                    <td className="py-1">{faz}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  )
}


/** Faixa no topo de qualquer aba quando um sistema está sem dado novo há 1+ dia ou falhou (com o motivo). */
function AvisoDadoVelho() {
  const { status } = useCentral(useShallow(s => ({ status: s.status })))
  if (!status) return null
  const NOMES_FONTE = nomesFonte()
  // pela hora da rodada (8h e 13h, 4 h de folga), não só pela data (29/11/2026)
  const agora = new Date()
  const rodada = rodadaPrevista(new Date(agora.getTime() - FOLGA_RODADA_MIN * 60000))
  const velhos = (Object.keys(NOMES_FONTE) as Fonte[]).flatMap(f => {
    const s = status.fontes[f]
    if (!s) return []
    const erro = !s.ok && s.erro ? ` (${s.erro.slice(0, 70)})` : ""
    // o Outlook atualiza sozinho a cada 5 min: fica fora da regra da rodada, só entra se falhar
    if (f !== "outlook" && dadoAtrasado(s.coletadoEm ?? s.data ?? undefined, agora)) return [`${NOMES_FONTE[f]} sem dado da rodada das ${rodada.getHours()}h de ${rodada.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}${erro}`]
    return !s.ok ? [`${NOMES_FONTE[f]} falhou${erro}`] : []
  })
  if (!velhos.length) return null
  return (
    <button type="button" onClick={() => ir("/integracoes")} title={`${velhos.join("\n")}\n\nClique para ver em Integrações`}
      className="no-apresentar flex w-full items-center gap-2 border-b border-[#F2B705] bg-[#FFF8DB] px-4 py-1.5 text-left text-xs text-[var(--selo-aviso-texto-forte)] hover:brightness-95">
      <AlertTriangle className="size-3.5 shrink-0" /><span className="truncate"><b>Dado velho:</b> {velhos.join(" · ")}</span>
      <span className="ml-auto shrink-0 font-semibold underline">ver Integrações</span>
    </button>
  )
}

/** No topo, de qualquer aba: "salvando..." enquanto houver gravação na fila e "salvo" por 2 s quando ela esvazia. */
function IndicadorGravacao() {
  const salvando = useCentral(s => s.salvando)
  const [acabou, setAcabou] = useState(false)
  const [antes, setAntes] = useState(salvando)
  // ajuste de estado no render (padrão do React para "derivar da mudança de prop"): 1+ → 0 = acabou de salvar
  if (antes !== salvando) { setAntes(salvando); if (antes > 0 && salvando === 0) setAcabou(true) }
  useEffect(() => {
    if (!acabou) return
    const t = setTimeout(() => setAcabou(false), 2000)
    return () => clearTimeout(t)
  }, [acabou])
  if (!salvando && !acabou) return null
  return (
    <span aria-live="polite" className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
      {salvando ? <><Loader2 className="size-3.5 animate-spin" />salvando...</> : <><Check className="size-3.5 text-primary" />salvo</>}
    </span>
  )
}

/** Conflito de edição no Dialog padrão (foco preso, Esc, role=dialog); Esc ou fechar = ficar com a do disco. */
function DialogoConflito() {
  const { conflitoEdicao, resolverConflito } = useCentral(useShallow(s => ({ conflitoEdicao: s.conflitoEdicao, resolverConflito: s.resolverConflito })))
  const campo = (r: unknown, k: string) => JSON.stringify((r as Record<string, unknown>)[k])
  const campos = conflitoEdicao ? Object.keys({ ...conflitoEdicao.minha, ...conflitoEdicao.atual }).filter(k => !["atualizadoEm", "criadoEm", "id"].includes(k) && campo(conflitoEdicao.minha, k) !== campo(conflitoEdicao.atual, k)) : []
  return (
    <Dialog open={!!conflitoEdicao} onOpenChange={aberto => !aberto && resolverConflito("atual")}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Alterado em outro lugar</DialogTitle>
          <DialogDescription>
            Este registro foi salvo em outro PC ou em outra aba depois que você abriu
            {conflitoEdicao && ` (em ${new Date(conflitoEdicao.atual.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })})`}. Qual versão vale?
          </DialogDescription>
        </DialogHeader>
        {campos.length > 0 && <p className="text-xs text-muted-foreground">Diferem: {campos.join(", ")}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => resolverConflito("atual")}>Usar a do disco</Button>
          <Button onClick={() => resolverConflito("minha")}>Manter a minha</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** A carga inicial não veio: diz o que houve e deixa tentar de novo (a Central também tenta sozinha quando a janela volta ao foco). */
function FalhaDeCarga({ aoTentar }: { aoTentar: () => Promise<void> }) {
  const [tentando, setTentando] = useState(false)
  return (
    <div role="alert" className="mx-auto mt-10 max-w-xl rounded-xl border bg-card p-6 text-center">
      <WifiOff className="mx-auto size-8 text-[var(--selo-perigo-texto)]" />
      <h2 className="mt-3 text-lg font-bold">Não foi possível carregar os dados</h2>
      <p className="mt-1 text-sm text-muted-foreground">O servidor local da Central (porta 4310) não respondeu. Ele pode estar parado ou o disco do OneDrive pode estar lento. Nada foi perdido: os dados continuam nos arquivos.</p>
      <Button className="mt-4" disabled={tentando} onClick={async () => { setTentando(true); try { await aoTentar() } finally { setTentando(false) } }}>
        {tentando ? <Loader2 className="size-4 animate-spin" /> : null}{tentando ? "Tentando" : "Tentar de novo"}
      </Button>
    </div>
  )
}

/** A Central em si: só monta depois do portão do login (o store carrega e consulta com a sessão já valendo). */
function Central({ usuario }: { usuario: Usuario }) {
  const { carregado, offline, falhaCarga, carregar, verificarMudancas } = useCentral(useShallow(s => ({ carregado: s.carregado, offline: s.offline, falhaCarga: s.falhaCarga, carregar: s.carregar, verificarMudancas: s.verificarMudancas })))
  // #/rc/<n>, #/pedido/<n> e #/pessoa/<id> abrem um painel por cima da tela em que a pessoa estava (ou do Financeiro, se veio direto pelo endereço)
  const rotaLida = useRota()
  const painel = painelDaRota(rotaLida)
  const [fundo, setFundo] = useState<string[]>(() => (painel ? ["financeiro"] : rotaLida))
  if (!painel && fundo !== rotaLida) setFundo(rotaLida)
  const rota = painel ? fundo : rotaLida
  const fecharPainel = useCallback(() => ir(`/${fundo.join("/")}`), [fundo])
  const [escuro, alternarTema] = useTema()
  const [fonte, mudarFonte] = useFonte()
  const [compacto, alternarDensidade] = useDensidade()
  const [busca, setBusca] = useState(false)
  const [ajuda, setAjuda] = useState(false)
  const abrirBusca = useCallback(() => setBusca(true), [])
  const abrirAjuda = useCallback(() => setAjuda(true), [])
  useAtalhos(abrirBusca, abrirAjuda, alternarDensidade)
  // o report mensal fica dentro de Projetos (/projetos/report); o endereço antigo /reports cai lá
  const aba = rota[0] === "projeto" || rota[0] === "reports" ? "projetos" : (rota[0] ?? "hoje")
  const subProjetos = rota[0] === "reports" ? "report" : rota[1]
  // sub-área aberta (Report, Pessoas, APPs), a mesma para o menu do desktop e o do celular
  const subDoMenu = rota[0] !== "projeto" && (subProjetos === "report" || subProjetos === "pessoas" || subProjetos === "apps") ? subProjetos : undefined

  useEffect(() => {
    carregar()
    window.addEventListener("focus", verificarMudancas)
    // sem rota na URL, abre na última aba usada (lembrada neste PC)
    if (!window.location.hash) { try { const u = localStorage.getItem("central-ultima-aba"); if (u && u !== "hoje") ir(`/${u}`) } catch { /* fica em Hoje */ } }
    return () => window.removeEventListener("focus", verificarMudancas)
  }, [carregar, verificarMudancas])
  useEffect(() => { try { localStorage.setItem("central-ultima-aba", aba) } catch { /* só nesta sessão */ } }, [aba])
  // tela que o master não liberou para este usuário (03/12/2026): vai para a primeira liberada
  useEffect(() => {
    if (ABAS.some(a => a.id === aba) && !abaLiberada(usuario, aba)) ir(`/${primeiraAbaLiberada(usuario, ABAS.map(a => a.id))}`)
  }, [aba, usuario])
  // favoritos que estavam só no navegador deste PC passam a valer nos dois (uma vez)
  useEffect(() => { if (carregado && !falhaCarga) subirFavoritosLocais() }, [carregado, falhaCarga])
  // voltar para uma tela devolve a rolagem em que ela estava
  useEffect(() => lembrarRolagem(), [])
  // a cada 10 s com a aba visível; minimizada, para (e confere na hora ao voltar)
  // avisos do Windows ligados: com a Central minimizada continua conferindo, a cada 2 min
  const avisos = useAvisosWindows()
  usePolling(verificarMudancas, INTERVALO_MS, carregado, avisos ? 120_000 : undefined)
  // altura da barra fixa do topo (muda com a letra e a largura): a barra da página do projeto para logo abaixo dela
  const topo = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = topo.current
    if (!el) return
    const medir = () => document.documentElement.style.setProperty("--altura-topo", `${el.offsetHeight}px`)
    medir()
    const obs = new ResizeObserver(medir)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  return (
    <div className="min-h-screen bg-muted/40">
      {/* fica sempre no topo ao rolar a página (logo, busca e as abas) */}
      <header ref={topo} className="sticky top-0 z-40 border-b bg-card shadow-sm">
        <div className="mx-auto flex max-w-[1760px] flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 md:py-3 lg:px-4">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-2 md:gap-x-4">
          {/* celular (02/12/2026): as abas ficam no menu ☰; o topo é uma linha só */}
          <MenuCelular abas={abasComNomes(usuario)} ativa={aba} subAbas={subAbas()} sub={subDoMenu}
            rodape={<>
              <BotaoAtualizarTudo comRotulo />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="flex items-center rounded-full border">
                  <Button variant="ghost" size="sm" className="h-8 rounded-full px-3 text-xs" onClick={() => mudarFonte(-5)} aria-label="Letra menor">A−</Button>
                  <span className="px-1 text-xs text-muted-foreground">{fonte}%</span>
                  <Button variant="ghost" size="sm" className="h-8 rounded-full px-3 text-sm font-bold" onClick={() => mudarFonte(5)} aria-label="Letra maior">A+</Button>
                </span>
                <Button variant="outline" size="sm" onClick={alternarDensidade}>{compacto ? <Rows4 className="size-4" /> : <Rows3 className="size-4" />}{compacto ? "Compacta" : "Confortável"}</Button>
                <Button variant="outline" size="sm" onClick={alternarTema}>{escuro ? <Sun className="size-4" /> : <Moon className="size-4" />}Tema {escuro ? "claro" : "escuro"}</Button>
              </div>
            </>} />
          <button type="button" className="flex items-center gap-3 text-left" onClick={() => ir("/hoje")}>
            <img src={escuro ? "/marca/logoBranco" : "/marca/logo"} alt={rotulo("empresa")} className="h-8 w-auto md:h-10" onError={e => { e.currentTarget.style.display = "none" }} />
            {/* tela estreita: só o logo (o título não cabe ao lado da busca e dos botões) */}
            <div className="hidden sm:block">
              <p className="sobretitulo leading-none">{rotulo("empresa")} · Projetos de capital</p>
              <h1 className="text-lg leading-tight">Central de Projetos</h1>
            </div>
          </button>
          <button type="button" onClick={() => setBusca(true)} title="Buscar em tudo (Ctrl+K ou /)"
            className="flex shrink-0 items-center gap-2 rounded-full border bg-muted/50 px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted lg:min-w-56">
            <Search className="size-4" /><span className="hidden lg:inline">Buscar em tudo</span>
            <kbd className="ml-auto hidden rounded border bg-card px-1.5 text-2xs lg:inline">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {offline && (
              <span className="flex items-center gap-1 rounded-full bg-[var(--selo-perigo-fundo)] px-3 py-1 text-xs font-bold text-[var(--selo-perigo-texto)]">
                <WifiOff className="size-3.5" />Servidor local parado
              </span>
            )}
            <IndicadorGravacao />
            <SinoNovidades />
            {/* no celular estes dois ficam no rodapé do menu ☰ */}
            <span className="hidden md:contents">
            <BotaoAtualizarTudo />
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" title="Exibição: tamanho da letra, densidade e tema"><Settings2 className="size-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-60">
                <DropdownMenuLabel>Exibição</DropdownMenuLabel>
                <div className="flex items-center justify-between gap-2 px-2 py-1.5 text-sm">
                  <span>Letra ({fonte}%)</span>
                  <span className="flex items-center rounded-full border">
                    <Button variant="ghost" size="sm" className="h-7 rounded-full px-2 text-xs" onClick={() => mudarFonte(-5)} aria-label="Letra menor">A−</Button>
                    <Button variant="ghost" size="sm" className="h-7 rounded-full px-2 text-sm font-bold" onClick={() => mudarFonte(5)} aria-label="Letra maior">A+</Button>
                  </span>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={e => { e.preventDefault(); alternarDensidade() }} className="gap-2">
                  {compacto ? <Rows4 className="size-4" /> : <Rows3 className="size-4" />}Densidade: {compacto ? "compacta" : "confortável"}
                  <DropdownMenuShortcut>Shift D</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={e => { e.preventDefault(); alternarTema() }} className="gap-2">
                  {escuro ? <Sun className="size-4" /> : <Moon className="size-4" />}Tema {escuro ? "claro" : "escuro"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            </span>
            <MenuUsuario usuario={usuario} />
          </div>
          </div>
          <BarraAbas abas={abasComNomes(usuario)} ativa={aba} atalhos={ATALHO_ABA} subAbas={subAbas()} sub={subDoMenu} />
        </div>
      </header>
      {carregado && aba !== "hoje" && aba !== "integracoes" && <AvisoDadoVelho />}
          {carregado && <AvisoSessao />}

      <main className="mx-auto max-w-[1760px] px-3 py-5 lg:px-4">
        {!carregado ? (
          <Carregando tipo="cartoes" />
        ) : falhaCarga ? (
          <FalhaDeCarga aoTentar={carregar} />
        ) : (
          <Suspense fallback={<Carregando tipo="tabela" n={6} />}>
          <ErroDaAba key={aba} nome={aba}>
            {rota[0] === "projeto" && rota[1] ? (
              <ProjetoPagina key={rota[1]} id={rota[1]} sub={rota[2]} />
            ) : aba === "projetos" ? (
              // Report mensal e Pessoas ficam no menu "Projetos" do topo (pedido do usuário, 05/11/2026): sem o seletor aqui
              subProjetos === "report" ? <ReportsView /> : subProjetos === "pessoas" ? <PessoasView /> : subProjetos === "apps" ? <AppsView /> : <ProjetosView />
            ) : aba === "documentos" ? (
              <DocumentosView docId={rota[1]} />
            ) : aba === "status" ? (
              <StatusEngenhariaView />
            ) : aba === "alocados" ? (
              <ProgramacaoView sub={rota[1]} os={rota[1] === "os" ? rota[2] : undefined} />
            ) : aba === "demandas" ? (
              <DemandasView />
            ) : aba === "zeev" ? (
              <ZeevView numero={rota[1]} />
            ) : aba === "estudos" ? (
              <EstudosView numero={rota[1]} />
            ) : aba === "tarefas" ? (
              <TarefasView />
            ) : aba === "financeiro" ? (
              <FinanceiroView />
            ) : aba === "terceiros" ? (
              <TerceirosView contrato={rota[1]} />
            ) : aba === "integracoes" ? (
              <IntegracoesView sub={rota[1]} />
            ) : aba === "reunioes" ? (
              <ReunioesView rota={rota} />
            ) : (
              <HojeView />
            )}
          </ErroDaAba>
          </Suspense>
        )}
      </main>
      <DialogoConflito />
      {carregado && painel && (
        <Suspense fallback={null}>
          {painel.tipo === "rc"
            ? <PainelRcDaRota key={painel.chave} numero={painel.chave} onFechar={fecharPainel} />
            : painel.tipo === "pessoa"
              ? <PainelPessoa key={painel.chave} id={painel.chave} onFechar={fecharPainel} />
            : painel.tipo === "email"
              ? <EmailDaRota key={painel.chave} id={painel.chave} onFechar={fecharPainel} />
              : <PainelPedido key={painel.chave} pedido={painel.chave} onFechar={fecharPainel} />}
        </Suspense>
      )}
      <BuscaGlobal aberta={busca} onFechar={() => setBusca(false)} />
      <DialogoAtalhos aberto={ajuda} onFechar={() => setAjuda(false)} />
    </div>
  )
}

/** Ícone da aba do navegador: o da marca, servido com sessão (antes do login fica o padrão do navegador). */
function aplicarIcone() {
  let link = document.querySelector<HTMLLinkElement>("link[rel=icon]")
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link) }
  link.href = "/marca/icone"
}

type Portao = { fase: "conferindo" } | { fase: "login" } | { fase: "trocar" } | { fase: "falha"; erro: string } | { fase: "dentro"; usuario: Usuario }

/**
 * Portão do login (29/11/2026): pergunta quem está logado antes de a Central carregar e consultar
 * (sem sessão, nenhuma consulta sai e nada de 401 em série). Qualquer chamada que depois receba 401 ou
 * "troque a senha" dispara o evento e a tela muda na hora.
 */
export default function App() {
  const [portao, setPortao] = useState<Portao>({ fase: "conferindo" })
  useEffect(() => {
    let vivo = true
    const login = () => { if (vivo) setPortao({ fase: "login" }) }
    const trocar = () => { if (vivo) setPortao(p => (p.fase === "login" ? p : { fase: "trocar" })) }
    window.addEventListener("central:login", login)
    window.addEventListener("central:trocar-senha", trocar)
    // com sessão, os nomes da configuração vêm antes de a Central montar (nenhum rótulo pisca vazio)
    acessoEu()
      .then(async u => {
        if (u.trocarSenha) { if (vivo) setPortao({ fase: "trocar" }); return }
        definirConfigPublica(await lerConfigPublica())
        aplicarIcone()
        if (vivo) setPortao({ fase: "dentro", usuario: u })
      })
      .catch(e => {
        if (e instanceof ErroSemLogin) login()
        else if (e instanceof ErroTrocarSenha) trocar()
        else if (vivo) setPortao({ fase: "falha", erro: (e as Error).message })
      })
    return () => {
      vivo = false
      window.removeEventListener("central:login", login)
      window.removeEventListener("central:trocar-senha", trocar)
    }
  }, [])
  if (portao.fase === "conferindo") return <div className="min-h-screen bg-muted/40" />
  if (portao.fase === "login") return <TelaLogin />
  if (portao.fase === "trocar") return <TrocarSenhaObrigatoria />
  if (portao.fase === "falha") return (
    <MolduraAcesso titulo="Central de Projetos">
      <ErroAcesso texto={`O servidor local da Central não respondeu (${portao.erro}). Nada foi perdido: os dados continuam nos arquivos.`} />
      <Button variant="outline" className="mt-4 h-10 w-full" onClick={() => window.location.reload()}>Tentar de novo</Button>
    </MolduraAcesso>
  )
  return <Central usuario={portao.usuario} />
}
