// Senhas dos sistemas que a Central acessa: grava no cofre do Windows (DPAPI) pelo
// servidor; no servidor Linux, no cofre cifrado com a chave dele. A tela só sabe se cada
// campo está guardado; a senha nunca volta para cá. Campo que vem da variável de ambiente
// do servidor fica travado ("definido pelo servidor").

import { useAcessoEu } from "@/lib/consultas"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { AlertTriangle, KeyRound, ShieldCheck } from "lucide-react"
import * as api from "@/lib/api"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { Carregando } from "./comum"
import { confirmar } from "@/lib/confirmar"
import { eMaster } from "@/lib/acesso"

export function SenhasSistemas() {
  const qc = useQueryClient()
  const { data: cofre, error } = useQuery({ queryKey: ["credenciais"], queryFn: api.credenciais })
  // só o master grava (o servidor também recusa os outros); até saber quem é, fica só a leitura
  const { data: eu } = useAcessoEu()
  const master = eu ? eMaster(eu) : false
  if (error) return <p className="text-sm text-destructive">Não deu para ler o cofre: {error.message}</p>
  if (!cofre) return <Carregando n={3} />
  return <PainelCofre cofre={cofre} master={master} aoMudar={c => qc.setQueryData(["credenciais"], c)} />
}

/** A tela do cofre já lido: o master grava, testa, apaga e faz backup; os outros só veem a situação. */
export function PainelCofre({ cofre, master, aoMudar }: { cofre: api.Credenciais; master: boolean; aoMudar: (c: api.Credenciais) => void }) {
  // sem a senha do backup não há cópia semanal: perdeu este PC ou o perfil do Windows, perdeu as senhas (29/11/2026)
  const semBackup = cofre.sistemas.some(s => s.id === "backup" && !s.completo)
  if (!master) {
    return (
      <div>
        <p className="mb-2 text-sm text-muted-foreground">Só o master mexe nas senhas dos sistemas.</p>
        <div className="divide-y rounded-lg border">
          {cofre.sistemas.map(s => (
            <div key={s.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
              <p className="w-28 font-semibold">{s.rotulo}</p>
              <SituacaoCredencial s={s} />
            </div>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div>
      {semBackup && (
        <p className="mb-2 flex items-center gap-2 rounded-md border border-[#F2B705] bg-[var(--selo-aviso-fundo)] px-3 py-2 text-sm text-[var(--selo-aviso-texto-forte)]">
          <AlertTriangle className="size-4 shrink-0" />
          <span><b>Senhas sem backup:</b> grave a &quot;Senha do backup&quot; na linha &quot;Backup do cofre&quot; abaixo para a cópia semanal começar. Anote essa senha fora do PC.</span>
        </p>
      )}
      <div className="divide-y rounded-lg border">
        {cofre.sistemas.map(s => <LinhaCredencial key={`${s.id}-${s.salvoEm}`} s={s} aoMudar={aoMudar} />)}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {cofre.cifra
          ? <>Cifradas (AES-256-GCM) com a chave deste servidor, só no servidor, em <span className="font-mono">{cofre.arquivo}</span>. O que vem da variável de ambiente do servidor vence e fica travado aqui.</>
          : <>Protegidas pelo Windows (só abrem no seu usuário, neste PC), fora do OneDrive, em <span className="font-mono">{cofre.arquivo}</span>.</>}
        Entram só no coletor do próprio sistema, na hora da coleta. Senha em branco mantém a guardada.
        Alocados e Outlook não precisam de senha.
      </p>
      <BackupCofre aoRestaurar={aoMudar} />
    </div>
  )
}

/** "guardada" (com a data no título) ou o que falta. */
function SituacaoCredencial({ s }: { s: api.CredencialSistema }) {
  const faltando = s.campos.filter(c => !c.opcional && !c.definido).map(c => c.rotulo)
  // tudo o que está definido vem das variáveis de ambiente do servidor
  const doServidor = s.campos.some(c => c.servidor) && s.campos.every(c => !c.definido || c.servidor)
  return s.completo
    ? <p className="inline-flex items-center gap-1 text-2xs text-[var(--marca-verde-escuro)]" title={s.salvoEm ? `gravada em ${new Date(s.salvoEm).toLocaleString("pt-BR")}` : undefined}><ShieldCheck className="size-3.5" />{doServidor ? "definido pelo servidor" : "guardada"}</p>
    : <p className="inline-flex items-center gap-1 text-2xs text-[var(--selo-perigo-texto)]" title={`Falta: ${faltando.join(", ")}`}><AlertTriangle className="size-3.5" />falta {faltando.join(", ").toLowerCase()}</p>
}

/**
 * Backup das senhas para trocar de PC: sai um arquivo cifrado com uma senha que você
 * escolhe (sem ela o arquivo não abre); no outro PC, "Restaurar" grava tudo no cofre de lá.
 */
function BackupCofre({ aoRestaurar }: { aoRestaurar: (c: api.Credenciais) => void }) {
  const [senha, setSenha] = useState("")
  const [ocupado, setOcupado] = useState(false)
  const exportar = async () => {
    setOcupado(true)
    try {
      const { arquivo } = await api.exportarCofre(senha)
      const url = URL.createObjectURL(new Blob([JSON.stringify(arquivo, null, 1)], { type: "application/json" }))
      const a = Object.assign(document.createElement("a"), { href: url, download: `central-senhas-${new Date().toISOString().slice(0, 10)}.json` })
      a.click()
      URL.revokeObjectURL(url)
      toast.success("Backup baixado. Guarde o arquivo e a senha separados.")
      setSenha("")
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }
  const restaurar = async (f?: File) => {
    if (!f) return
    setOcupado(true)
    try {
      aoRestaurar(await api.importarCofre(senha, JSON.parse(await f.text())))
      toast.success("Senhas restauradas neste PC.")
      setSenha("")
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }
  return (
    <details className="mt-3 rounded-lg border px-3 py-2 text-sm">
      <summary className="cursor-pointer font-semibold">Backup das senhas (para trocar de PC)</summary>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">
          <span className="text-2xs text-muted-foreground">Senha do backup (8+ caracteres)</span>
          <input type="password" autoComplete="new-password" className="h-8 w-56 rounded-md border border-input bg-background px-2" value={senha} onChange={e => setSenha(e.target.value)} />
        </label>
        <Button size="sm" variant="outline" disabled={senha.length < 8 || ocupado} onClick={exportar}>Exportar backup</Button>
        <label className={cn("inline-flex h-8 cursor-pointer items-center rounded-md border px-3 text-sm font-medium hover:bg-accent", (senha.length < 8 || ocupado) && "pointer-events-none opacity-50")}>
          Restaurar de um arquivo
          <input type="file" accept=".json,application/json" className="hidden" onChange={e => restaurar(e.target.files?.[0])} />
        </label>
      </div>
      <p className="mt-1 text-2xs text-muted-foreground">O arquivo sai cifrado (AES-256): sem a senha do backup ninguém lê. No outro PC, use a mesma senha para restaurar.</p>
    </details>
  )
}

function LinhaCredencial({ s, aoMudar }: { s: api.CredencialSistema; aoMudar: (c: api.Credenciais) => void }) {
  const inicial = () => Object.fromEntries(s.campos.map(c => [c.chave, c.secreto ? "" : (c.valor ?? "")]))
  const [valores, setValores] = useState<Record<string, string>>(inicial)
  const [ocupado, setOcupado] = useState(false)
  const mudou = s.campos.some(c => (c.secreto ? valores[c.chave] !== "" : valores[c.chave] !== (c.valor ?? "")))

  const executar = async (acao: () => Promise<api.Credenciais>, ok: string) => {
    setOcupado(true)
    try {
      aoMudar(await acao())
      toast.success(ok)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  return (
    <form className="flex flex-wrap items-end gap-x-3 gap-y-2 px-3 py-2.5 text-sm" autoComplete="off"
      onSubmit={ev => { ev.preventDefault(); if (mudou) executar(() => api.salvarCredencial(s.id, valores), `Credencial do ${s.rotulo} guardada`) }}>
      <div className="w-28">
        <p className="font-semibold">{s.rotulo}</p>
        <SituacaoCredencial s={s} />
      </div>
      {s.campos.map(c => (
        <label key={c.chave} className={cn("flex flex-col gap-0.5", c.secreto ? "w-44" : c.opcional ? "w-32" : "w-56")}>
          <span className="text-2xs text-muted-foreground">{c.rotulo}{c.opcional && " (opcional)"}</span>
          <input
            type={c.secreto ? "password" : "text"}
            autoComplete={c.secreto ? "new-password" : "off"}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
            // vem da variável de ambiente do servidor: ela vence, então não se grava por cima pela tela
            disabled={c.servidor}
            title={c.servidor ? "Definido pela variável de ambiente do servidor: para mudar, troque a variável no painel do servidor." : undefined}
            placeholder={c.servidor ? "definido pelo servidor" : c.secreto ? (c.definido ? "•••••• (guardada)" : "senha") : ""}
            value={valores[c.chave] ?? ""}
            onChange={ev => setValores(v => ({ ...v, [c.chave]: ev.target.value }))}
          />
        </label>
      ))}
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={!mudou || ocupado}><KeyRound className="size-4" />Guardar</Button>
        {s.completo && (
          <Button type="button" size="sm" variant="outline" disabled={ocupado} title="Só faz o login, para conferir se a senha guardada está certa"
            onClick={async () => {
              setOcupado(true)
              try {
                const r = await api.testarCredencial(s.id)
                if (r.ok === true) toast.success(r.mensagem)
                else if (r.ok === false) toast.error(r.mensagem)
                else toast.info(r.mensagem)
              } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
            }}>Testar</Button>
        )}
        {s.salvoEm && (
          <Button type="button" size="sm" variant="ghost" disabled={ocupado}
            onClick={async () => { if (await confirmar({ titulo: `Apagar a credencial guardada do ${s.rotulo}?`, texto: "A coleta dessa fonte para de funcionar até a senha ser gravada de novo. Não dá para desfazer.", acao: "Apagar", perigo: true })) executar(() => api.apagarCredencial(s.id), `Credencial do ${s.rotulo} apagada`) }}>
            Apagar
          </Button>
        )}
      </div>
      {s.dica && <p className="basis-full pl-[7.75rem] text-2xs text-muted-foreground">{s.dica}</p>}
    </form>
  )
}
