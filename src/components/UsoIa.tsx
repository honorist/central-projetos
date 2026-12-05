// Uso do limite grátis do Groq (29/11/2026), em Configurar. Pedidos por dia: o que o Groq informou na última
// resposta (vale para a chave toda, nos dois PCs). Tokens por dia: o Groq não informa, então é a soma do que a
// Central gastou hoje nos dois PCs. Barra verde; amarela a partir de 80% e vermelha a partir de 95% do limite.

import { useEffect, useState } from "react"
import * as api from "@/lib/api"
import { rotulo } from "@/lib/configPublica"

const pct = (usado: number, limite: number) => (limite > 0 ? Math.min(100, Math.round((usado / limite) * 100)) : 0)
const cor = (p: number) => (p >= 95 ? "#9B1C21" : p >= 80 ? "#C98A00" : "var(--marca-verde-escuro)")
const n = (v: number) => v.toLocaleString("pt-BR")
const hm = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })

function Barra({ titulo, usado, limite, nota }: { titulo: string; usado: number; limite: number; nota: string }) {
  const p = pct(usado, limite)
  return (
    <div className="rounded-lg border bg-muted/40 px-3 py-2">
      <p className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold">{titulo}</span>
        <span className="tabular-nums"><b>{n(usado)}</b> de {n(limite)} ({p}%)</span>
      </p>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-border" role="img" aria-label={`${titulo}: ${n(usado)} de ${n(limite)}`}>
        <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.max(p, usado ? 2 : 0)}%`, background: cor(p) }} />
      </div>
      <p className="mt-1 text-2xs text-muted-foreground">{nota}</p>
    </div>
  )
}

export function UsoIa() {
  const [uso, setUso] = useState<api.UsoIa | null>(null)
  const [erro, setErro] = useState("")
  useEffect(() => {
    let vivo = true
    const ler = () => api.usoIa().then(u => vivo && setUso(u)).catch(e => vivo && setErro((e as Error).message))
    void ler()
    const t = setInterval(ler, 60000)
    return () => { vivo = false; clearInterval(t) }
  }, [])
  if (erro) return <p className="text-xs text-muted-foreground">Não deu para ler o uso: {erro}</p>
  if (!uso) return <p className="text-xs text-muted-foreground">carregando...</p>
  // qual IA cada lugar usa (29/11/2026, o usuário: "onde eu vejo qual IA foi usada?"); a janela da APP também mostra no topo
  const qualIa = (
    <ul className="mb-2 space-y-0.5 text-xs">
      <li><b>Análise de riscos (APP)</b> (Sugerir pela atividade e Melhorar): Claude Fable com esforço baixo. A janela mostra "Feito pelo Claude" ou "Feito pelo Groq".</li>
      <li><b>Texto que vai para outras pessoas</b>: cobrança e resposta de e-mail pelo Claude Sonnet, texto da diretoria pelo Claude Opus, {rotulo("demandas")} pelo Claude Haiku. O aviso verde depois de melhorar diz qual foi.</li>
      <li><b>Uso interno</b> (resumo do FAST, etiquetas e organização das notas, nova compra do Zeev): {uso.motor === "groq" ? `Groq (${uso.modelo})` : "Claude deste PC (sem chave do Groq); a compra do Zeev sai com o texto modelo"}.</li>
      <li>Onde não há Claude instalado (nuvem ou outro PC), o que seria do Claude sai pelo Groq.</li>
    </ul>
  )
  if (uso.motor !== "groq") return <div>{qualIa}<p className="text-xs text-muted-foreground">Sem chave do Groq gravada: sem limite para acompanhar aqui.</p></div>

  const g = uso.groq
  const pedidosUsados = g?.limiteDia != null && g.restantesDia != null ? g.limiteDia - g.restantesDia : uso.hoje.pedidos
  const limitePedidos = g?.limiteDia ?? uso.limites.pedidosDia
  return (
    <div className="space-y-2">
      {qualIa}
      <div className="grid gap-2 sm:grid-cols-2">
        <Barra titulo="Pedidos hoje" usado={pedidosUsados} limite={limitePedidos}
          nota={g ? `Informado pelo Groq às ${hm(g.em)} (vale para a chave toda).` : `Contados pela Central hoje (${n(uso.hoje.pedidos)}); o Groq ainda não informou.`} />
        <Barra titulo="Tokens hoje" usado={uso.hoje.tokens} limite={uso.limites.tokensDia}
          nota="Soma do que a Central gastou hoje nos dois PCs (o Groq não informa este)." />
      </div>
      <p className="text-2xs text-muted-foreground">
        Modelo {uso.modelo}. Também há limite por minuto ({uso.limites.pedidosMin} pedidos e {n(uso.limites.tokensMin)} tokens): se estourar, a mensagem diz quando volta.
        {g?.restantesMin != null && ` No último pedido sobravam ${n(g.restantesMin)} tokens no minuto.`} Atualiza a cada minuto.
      </p>
    </div>
  )
}
