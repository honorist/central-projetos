// Tela de entrada da Central (29/11/2026): login, criar o master na primeira vez, ou aviso de não configurada.

import { useEffect, useState, type ComponentProps, type ReactNode } from "react"
import { AlertTriangle, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { acessoEstado, criarMaster, entrar } from "@/lib/api"
import { problemaDaSenha } from "@/lib/acesso"

const temaEscuro = () => { try { return localStorage.getItem("central-tema") === "escuro" } catch { return false } }

/** Fundo e cartão centrado das telas de acesso (cabe em 360 px de largura). */
export function MolduraAcesso({ titulo, subtitulo, children }: { titulo: string; subtitulo?: string; children: ReactNode }) {
  const escuro = temaEscuro()
  // o tema do App só é aplicado depois do login: aqui ele vale também
  useEffect(() => { document.documentElement.classList.toggle("dark", escuro) }, [escuro])
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4 py-8">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
        {/* antes do login a tela não lê a configuração; o ícone é o próprio da Central, sem a marca da empresa */}
        <img src="/icone-central.svg" alt="" className="mb-3 size-10" />
        <p className="sobretitulo leading-none">Projetos de capital</p>
        <h1 className="mt-1 text-xl leading-tight">{titulo}</h1>
        {subtitulo && <p className="mt-1 text-sm text-muted-foreground">{subtitulo}</p>}
        <div className="mt-5">{children}</div>
      </div>
    </div>
  )
}

/** Um campo da tela de acesso: rótulo em cima e caixa da largura do cartão. */
export function CampoAcesso({ id, rotulo, ...props }: { id: string; rotulo: string } & ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} className="h-10 text-base" required {...props} />
    </div>
  )
}

/** Mensagem de erro do formulário (lida pelo leitor de tela). */
export function ErroAcesso({ texto }: { texto: string }) {
  if (!texto) return null
  return (
    <p role="alert" className="flex items-start gap-2 rounded-md bg-[var(--selo-perigo-fundo)] px-3 py-2 text-sm text-[var(--selo-perigo-texto)]">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />{texto}
    </p>
  )
}

function CaixaContinuar({ marcada, aoMudar }: { marcada: boolean; aoMudar: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 shrink-0 accent-[var(--marca-verde-escuro)]" checked={marcada} onChange={e => aoMudar(e.target.checked)} />
      Continuar conectado por 30 dias
    </label>
  )
}

function BotaoEnviar({ ocupado, children }: { ocupado: boolean; children: ReactNode }) {
  return (
    <Button type="submit" className="h-10 w-full text-base" disabled={ocupado}>
      {ocupado && <Loader2 className="size-4 animate-spin" />}{children}
    </Button>
  )
}

/** Depois de entrar, a página recarrega para o store carregar já com a sessão. */
const recarregar = () => window.location.reload()

function FormEntrar() {
  const [email, setEmail] = useState("")
  const [senha, setSenha] = useState("")
  const [continuar, setContinuar] = useState(true)
  const [erro, setErro] = useState("")
  const [ocupado, setOcupado] = useState(false)
  return (
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault()
      setErro(""); setOcupado(true)
      try { await entrar(email, senha, continuar); recarregar() } catch (x) { setErro((x as Error).message); setOcupado(false) }
    }}>
      <CampoAcesso id="login-email" rotulo="E-mail" type="email" autoComplete="username" inputMode="email" autoFocus value={email} onChange={e => setEmail(e.target.value)} />
      <CampoAcesso id="login-senha" rotulo="Senha" type="password" autoComplete="current-password" value={senha} onChange={e => setSenha(e.target.value)} />
      <CaixaContinuar marcada={continuar} aoMudar={setContinuar} />
      <ErroAcesso texto={erro} />
      <BotaoEnviar ocupado={ocupado}>Entrar</BotaoEnviar>
    </form>
  )
}

function FormCriarMaster() {
  const [nome, setNome] = useState("")
  const [email, setEmail] = useState("")
  const [senha, setSenha] = useState("")
  const [repetir, setRepetir] = useState("")
  const [continuar, setContinuar] = useState(true)
  const [erro, setErro] = useState("")
  const [ocupado, setOcupado] = useState(false)
  return (
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault()
      const problema = problemaDaSenha(senha, repetir)
      if (problema) { setErro(problema); return }
      setErro(""); setOcupado(true)
      try { await criarMaster({ nome, email, senha, continuar }); recarregar() } catch (x) { setErro((x as Error).message); setOcupado(false) }
    }}>
      <CampoAcesso id="master-nome" rotulo="Nome" autoComplete="name" autoFocus value={nome} onChange={e => setNome(e.target.value)} />
      <CampoAcesso id="master-email" rotulo="E-mail" type="email" autoComplete="username" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} />
      <CampoAcesso id="master-senha" rotulo="Senha" type="password" autoComplete="new-password" value={senha} onChange={e => setSenha(e.target.value)} />
      <CampoAcesso id="master-repetir" rotulo="Repetir a senha" type="password" autoComplete="new-password" value={repetir} onChange={e => setRepetir(e.target.value)} />
      <CaixaContinuar marcada={continuar} aoMudar={setContinuar} />
      <ErroAcesso texto={erro} />
      <BotaoEnviar ocupado={ocupado}>Criar e entrar</BotaoEnviar>
    </form>
  )
}

type Estado = { temMaster: boolean; podeCriarMaster: boolean }

/** O App mostra esta tela quando a API responde 401 (sem sessão). */
export function TelaLogin() {
  const [estado, setEstado] = useState<Estado | null>(null)
  const [falhou, setFalhou] = useState("")
  useEffect(() => {
    acessoEstado().then(setEstado).catch(e => setFalhou((e as Error).message))
  }, [])
  if (falhou) return (
    <MolduraAcesso titulo="Central de Projetos">
      <ErroAcesso texto={`O servidor da Central não respondeu (${falhou}).`} />
      <Button variant="outline" className="mt-4 h-10 w-full" onClick={recarregar}>Tentar de novo</Button>
    </MolduraAcesso>
  )
  if (!estado) return (
    <MolduraAcesso titulo="Central de Projetos">
      <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Conferindo...</p>
    </MolduraAcesso>
  )
  if (estado.temMaster) return <MolduraAcesso titulo="Central de Projetos"><FormEntrar /></MolduraAcesso>
  if (estado.podeCriarMaster) return <MolduraAcesso titulo="Criar o usuário master"><FormCriarMaster /></MolduraAcesso>
  return (
    <MolduraAcesso titulo="Central de Projetos">
      <p className="text-sm">A Central ainda não foi configurada. Abra no PC onde ela está instalada.</p>
    </MolduraAcesso>
  )
}
