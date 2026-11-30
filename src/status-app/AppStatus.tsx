// App "Status Engenharia" para outra pessoa (leiga): entra com o usuário e a senha dela do
// GreenDocs uma vez (a senha fica guardada no PC dela), clica em Atualizar e vê o mesmo
// quadro da aba Status Engenharia da Central. Fala só com o servidor local do app.

import { useCallback, useEffect, useState } from "react"
import { Loader2, LogOut, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { StatusEquipe } from "@/lib/tipos"
import { EquipeStatus, PainelStatus, type PessoaEquipe } from "@/components/status/PainelStatus"

interface Estado {
  email: string | null
  temStatus: boolean
  coleta: { estado: "parado" | "rodando" | "ok" | "erro" | "senha"; progresso: { feito: number; total: number } | null; mensagem: string; inicio: string | null; fim: string | null }
}

async function chamar<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } })
  const corpo = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(corpo.erro ?? `Erro ${r.status}`)
  return corpo as T
}

export function AppStatus() {
  const [estado, setEstado] = useState<Estado | null>(null)
  const [st, setSt] = useState<StatusEquipe | null>(null)
  const ler = useCallback(async () => {
    const e = await chamar<Estado>("/api/estado")
    setEstado(antes => {
      // terminou agora: busca o quadro novo
      if (antes?.coleta.estado === "rodando" && e.coleta.estado !== "rodando") {
        if (e.coleta.estado === "ok") { toast.success("Status atualizado"); chamar<StatusEquipe | null>("/api/status").then(setSt) }
        else if (e.coleta.estado === "erro") toast.error(e.coleta.mensagem)
      }
      return e
    })
    return e
  }, [])

  useEffect(() => {
    // primeira leitura ao abrir (o setState acontece depois do fetch, não dentro do efeito)
    const t = setTimeout(() => {
      ler().then(e => { if (e.temStatus) chamar<StatusEquipe | null>("/api/status").then(setSt) }).catch(() => {})
    }, 0)
    return () => clearTimeout(t)
  }, [ler])
  const rodando = estado?.coleta.estado === "rodando"
  useEffect(() => {
    if (!rodando) return
    const t = setInterval(() => { ler().catch(() => {}) }, 2000)
    return () => clearInterval(t)
  }, [rodando, ler])

  if (!estado) return <p className="p-6 text-sm text-muted-foreground">Abrindo...</p>
  if (!estado.email || estado.coleta.estado === "senha") {
    return <Entrar aviso={estado.coleta.estado === "senha" ? estado.coleta.mensagem : ""} emailAntes={estado.email} aoEntrar={() => ler()} />
  }

  async function atualizar() {
    try { await chamar("/api/atualizar", { method: "POST" }); await ler() } catch (e) { toast.error((e as Error).message) }
  }
  async function sair() {
    await chamar("/api/sair", { method: "POST" })
    await ler()
  }
  const p = estado.coleta.progresso
  const pct = p && p.total ? Math.round((p.feito / p.total) * 100) : 0

  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-[1600px] items-center gap-3 px-4 py-3">
          <div>
            <p className="sobretitulo leading-none">Engenharia</p>
            <h1 className="text-lg leading-tight">Status Engenharia</h1>
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            {estado.email}
            <Button size="sm" variant="ghost" onClick={sair} title="Trocar o usuário do GreenDocs"><LogOut className="size-4" />Trocar usuário</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] px-4 py-5">
        <PainelStatus
          st={st}
          urlSlide="/api/slide"
          vazio={<>Ainda não há status. Clique em <b>Atualizar</b>. A primeira vez demora (pode passar de meia hora, porque lê todos os documentos); as próximas são bem mais rápidas.</>}
          antes={<>
            <Button size="sm" onClick={atualizar} disabled={rodando}>
              {rodando ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}{rodando ? "Atualizando..." : "Atualizar"}
            </Button>
            {rodando && (
              <div className="min-w-56">
                {p ? <div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-[var(--marca-verde-escuro)] transition-all" style={{ width: `${pct}%` }} /></div> : null}
                <p className="text-[11px] text-muted-foreground">{p ? `${p.feito.toLocaleString("pt-BR")} de ${p.total.toLocaleString("pt-BR")} documentos` : estado.coleta.mensagem}</p>
              </div>
            )}
            {!rodando && estado.coleta.estado === "erro" && <span className="text-xs text-destructive">{estado.coleta.mensagem}</span>}
            <EquipeStatus
              carregar={() => chamar<PessoaEquipe[]>("/api/equipe")}
              salvar={l => chamar<PessoaEquipe[]>("/api/equipe", { method: "PUT", body: JSON.stringify(l) })}
              naoListados={st?.naoListados}
            />
          </>}
        />
      </main>
    </div>
  )
}

function Entrar({ aviso, emailAntes, aoEntrar }: { aviso: string; emailAntes: string | null; aoEntrar: () => void }) {
  const [email, setEmail] = useState(emailAntes ?? "")
  const [senha, setSenha] = useState("")
  const [entrando, setEntrando] = useState(false)
  const [erro, setErro] = useState("")
  async function entrar(e: React.FormEvent) {
    e.preventDefault()
    setEntrando(true); setErro("")
    try { await chamar("/api/login", { method: "POST", body: JSON.stringify({ email, senha }) }); aoEntrar() } catch (err) { setErro((err as Error).message) } finally { setEntrando(false) }
  }
  return (
    <div className="grid min-h-screen place-items-center bg-muted/40 p-4">
      <form onSubmit={entrar} className="w-full max-w-sm space-y-3 rounded-xl border bg-card p-6 shadow-[0_12px_32px_rgba(43,46,43,.12)]">
        <h1 className="text-lg">Status Engenharia</h1>
        <p className="text-sm text-muted-foreground">Entre com o seu usuário e senha do <b>GreenDocs</b>. A senha fica guardada só neste computador e não precisa ser digitada de novo.</p>
        {aviso && <p className="rounded-md bg-[#FFF4CC] p-2 text-sm text-[#7A5B00]">{aviso}</p>}
        <label className="block text-sm">E-mail do GreenDocs
          <input className="mt-1 w-full rounded-md border bg-background px-3 py-2" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required />
        </label>
        <label className="block text-sm">Senha
          <input className="mt-1 w-full rounded-md border bg-background px-3 py-2" type="password" autoComplete="current-password" value={senha} onChange={e => setSenha(e.target.value)} required />
        </label>
        {erro && <p className="text-sm text-destructive">{erro}</p>}
        <Button type="submit" className="w-full" disabled={entrando}>{entrando ? "Conferindo no GreenDocs..." : "Entrar"}</Button>
      </form>
    </div>
  )
}
