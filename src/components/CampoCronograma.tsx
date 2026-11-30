// Cronograma (.mpp) do projeto, escolhido na configuração do projeto: a lista mostra só os NOMES
// dos arquivos da pasta da carteira; a Central abre apenas o arquivo ligado (há projetos de colegas lá).

import { useEffect, useState } from "react"
import { CalendarRange, FolderOpen } from "lucide-react"
import * as api from "@/lib/api"
import type { DaColeta, Projeto } from "@/lib/tipos"

/** Palavras do nome sem acento, para sugerir o cronograma do projeto pelo nome (o usuário confirma). */
const palavras = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !/^(gb|de|da|do|das|dos|para|com|fase|rev\d*)$/.test(w))
function sugerirCronograma(p: Projeto, arquivos: string[]) {
  const alvo = new Set(palavras(p.nome))
  const notas = arquivos.filter(a => !/^(ENCERRADOS|OBSOLETOS)\\/i.test(a)).map(a => ({ a, n: palavras(a.replace(/\.mpp$/i, "")).filter(w => alvo.has(w)).length }))
  return notas.filter(x => x.n >= 2 || (alvo.size === 1 && x.n === 1)).sort((x, y) => y.n - x.n).slice(0, 3).map(x => x.a)
}

/** Pasta do projeto em empresa.pastaProjetos (só os nomes das pastas), com sugestão pelo nome. */
export function CampoPasta({ p, aoMudar }: { p: Projeto; aoMudar: (pasta: string | undefined) => void }) {
  const [pastas, setPastas] = useState<string[] | null>(null)
  const [erro, setErro] = useState("")
  useEffect(() => {
    let vivo = true
    api.pastasProjetos().then(r => { if (vivo) setPastas(r.pastas) }).catch(e => { if (vivo) { setPastas([]); setErro((e as Error).message) } })
    return () => { vivo = false }
  }, [])
  const sugestoes = pastas && !p.pasta ? sugerirCronograma(p, pastas) : []
  return (
    <div className="space-y-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
        <select className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" value={p.pasta ?? ""} onChange={e => aoMudar(e.target.value || undefined)} aria-label="Pasta do projeto no OneDrive">
          <option value="">{pastas === null ? "carregando as pastas..." : "sem pasta ligada"}</option>
          {p.pasta && pastas && !pastas.includes(p.pasta) && <option value={p.pasta}>{p.pasta} (não está mais em 01 - Projetos)</option>}
          {p.pasta && !pastas && <option value={p.pasta}>{p.pasta}</option>}
          {(pastas ?? []).map(a => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      {erro && <p className="text-2xs text-destructive">{erro}</p>}
      {sugestoes.length > 0 && (
        <p className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">parece ser:
          {sugestoes.map(s => <button key={s} type="button" className="rounded-full border border-dashed px-2 py-0.5 hover:border-primary hover:text-foreground" onClick={() => aoMudar(s)}>{s}</button>)}
        </p>
      )}
    </div>
  )
}

/** Seletor do cronograma na configuração do projeto, com as sugestões pelo nome. */
export function CampoCronograma({ p, aoMudar }: { p: Projeto; aoMudar: (arquivo: string | undefined) => void }) {
  const [arquivos, setArquivos] = useState<string[] | null>(null)
  const [erro, setErro] = useState("")
  // a pasta não abre neste computador (rede interna): a lista é a da última coleta do PC do trabalho (30/11/2026)
  const [daColeta, setDaColeta] = useState<DaColeta | undefined>()
  useEffect(() => {
    let vivo = true
    api.cronogramasArquivos().then(r => { if (vivo) { setArquivos(r.arquivos); setDaColeta(r.daColeta) } }).catch(e => { if (vivo) { setArquivos([]); setErro((e as Error).message) } })
    return () => { vivo = false }
  }, [])
  const sugestoes = arquivos && !p.cronograma ? sugerirCronograma(p, arquivos) : []
  return (
    <div className="space-y-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <CalendarRange className="size-3.5 shrink-0 text-muted-foreground" />
        <select className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" value={p.cronograma ?? ""} onChange={e => aoMudar(e.target.value || undefined)} aria-label="Cronograma do projeto">
          <option value="">{arquivos === null ? "carregando a lista..." : "sem cronograma ligado"}</option>
          {p.cronograma && arquivos && !arquivos.includes(p.cronograma) && <option value={p.cronograma}>{p.cronograma} (não está mais na pasta)</option>}
          {p.cronograma && !arquivos && <option value={p.cronograma}>{p.cronograma}</option>}
          {(arquivos ?? []).map(a => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      {erro && <p className="text-2xs text-[#8A6100]">{erro}</p>}
      {daColeta && (
        <p className="text-2xs text-muted-foreground" title="A pasta da carteira fica na rede interna e não abre neste computador">
          lista da coleta de {new Date(daColeta.coletadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}{daColeta.pc ? ` no ${daColeta.pc}` : ""}; para atualizar, Atualizar &gt; Cronogramas no PC do trabalho
        </p>
      )}
      {sugestoes.length > 0 && (
        <p className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">parece ser:
          {sugestoes.map(s => <button key={s} type="button" className="rounded-full border border-dashed px-2 py-0.5 hover:border-primary hover:text-foreground" onClick={() => aoMudar(s)}>{s.replace(/\.mpp$/i, "")}</button>)}
        </p>
      )}
    </div>
  )
}
