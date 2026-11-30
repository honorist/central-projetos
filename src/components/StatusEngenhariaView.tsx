// Status Engenharia: o slide da reunião de segunda, direto na Central. Vem de uma
// varredura própria do GreenDocs (status_engenharia do MCP), disparada só pelo botão
// desta página: a coleta normal da Central não varre a equipe (pedido do usuário,
// 23/10/2026: a varredura tomava uns 10 min de cada rodada). Todos da equipe aparecem:
// quem tem pendência no quadro, quem zerou com as entregas do período, e quem
// não teve movimento. A lista de nomes é editável (botão "Equipe (nomes)").
// O quadro e o editor são os mesmos do app Status Engenharia (components/status).
// Abaixo, a pauta da reunião: o que está com cada pessoa, o mais antigo primeiro.

import { useState } from "react"
import { Copy, Mail } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import * as api from "@/lib/api"
import { pautaSegunda } from "@/lib/relatorio"
import { hojeISO } from "@/lib/vinculos"
import { data } from "@/lib/format"
import { ir } from "@/lib/rota"
import { escaparHtml, type Cobranca } from "@/lib/cobranca"
import { DialogEmail } from "./Cobranca"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"
import { Dias, Secao, Vazio } from "./comum"
import { EquipeStatus, PainelStatus } from "./status/PainelStatus"

export function StatusEngenhariaView() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const st = snaps.greendocs?.statusEquipe
  return (
    <div className="space-y-4">
      <PainelStatus
        st={st}
        urlSlide="/api/status-engenharia/slide"
        vazio="Ainda não há status da equipe. Clique em Atualizar status da equipe (varre o GreenDocs inteiro, leva alguns minutos). A atualização normal da Central não faz essa varredura."
        antes={<>
          <BotaoAtualizar tarefa="status" rotulo="Atualizar status da equipe" variante="default" titulo="Varre a equipe inteira no GreenDocs (leva alguns minutos). Só roda por este botão; o Atualizar tudo não faz isso" />
          <EstadoExecucao tarefa="status" />
          <EquipeStatus carregar={api.equipeStatus} salvar={api.salvarEquipeStatus} naoListados={st?.naoListados} />
        </>}
      />
      <PautaSegunda />
    </div>
  )
}

const POR_PESSOA = 5

function PautaSegunda() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const st = snaps.greendocs?.statusEquipe
  const comAlgo = pautaSegunda(st?.pessoas ?? [])
  const semPendencia = (st?.pessoas.length ?? 0) - comAlgo.length
  const texto = () => [
    `Pauta da reunião de engenharia, ${data(hojeISO())}`, "",
    ...comAlgo.flatMap(p => [
      `${p.nome} (${p.docs.length} pendentes; o mais antigo há ${p.maisAntigo} dias)`,
      ...p.docs.slice(0, POR_PESSOA).map(d => `  - ${d.item}${d.rev ? ` rev ${d.rev}` : ""} ${d.titulo ?? ""} | ${d.etapa} | ${d.dias} dias`),
      "",
    ]),
  ].join("\n")
  const copiar = async () => {
    try { await navigator.clipboard.writeText(texto()); toast.success("Pauta copiada.") } catch { toast.error("Não deu para copiar.") }
  }
  // abre a janela de e-mail (ver, copiar ou criar o rascunho), como em todas as telas (29/11/2026)
  const [pauta, setPauta] = useState<Cobranca | null>(null)
  const rascunho = () => {
    const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:13px"><p>Pauta da reunião de engenharia, ${data(hojeISO())}.</p>${comAlgo.map(p => `<p style="margin:10px 0 2px"><b>${escaparHtml(p.nome)}</b>: ${p.docs.length} pendentes, o mais antigo há ${p.maisAntigo} dias</p><ul style="margin:0 0 0 18px;padding:0">${p.docs.slice(0, POR_PESSOA).map(d => `<li>${escaparHtml(`${d.item}${d.rev ? ` rev ${d.rev}` : ""} ${d.titulo ?? ""}`)} · ${escaparHtml(d.etapa)} · ${d.dias} dias</li>`).join("")}</ul>`).join("")}</div>`
    setPauta({ para: "", assunto: `Pauta da reunião de engenharia, ${data(hojeISO())}`, html, texto: texto() })
  }
  return (
    <Secao titulo="Pauta da reunião de segunda" acao={comAlgo.length > 0 && (
      <span className="flex gap-1.5">
        <Button size="sm" variant="outline" onClick={copiar}><Copy className="size-4" />Copiar pauta</Button>
        <Button size="sm" variant="outline" onClick={rascunho}><Mail className="size-4" />E-mail da pauta</Button>
        {pauta && <DialogEmail titulo="Pauta da reunião de segunda" descricao={`${comAlgo.length} pessoas com pendência`} base={pauta} onFechar={() => setPauta(null)} />}
      </span>
    )}>
      <p className="-mt-1 mb-3 text-sm text-muted-foreground">
        Roteiro para cobrar cada pessoa na reunião: os {POR_PESSOA} documentos parados há mais tempo com ela no GreenDocs, quem tem o mais antigo primeiro.
        Use <b>Copiar pauta</b> ou <b>E-mail da pauta</b> para mandar antes da reunião. Mesma varredura do quadro acima{st ? ` (${data(st.posicao.slice(0, 10))})` : ""}.
      </p>
      {!st ? <Vazio>Clique em Atualizar status da equipe (no alto da página) para montar a pauta.</Vazio>
        : !comAlgo.length ? <Vazio>Ninguém da equipe com documento pendente no GreenDocs.</Vazio> : (<>
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {comAlgo.map(p => (
              <div key={p.nome} className="rounded-xl border bg-card p-3">
                <p className="flex items-center gap-2 font-semibold">{p.nome}<span className="ml-auto text-xs font-normal text-muted-foreground">{p.docs.length} pendentes</span></p>
                <ul className="mt-2 space-y-1">
                  {p.docs.slice(0, POR_PESSOA).map(d => (
                    <li key={`${d.item}-${d.rev}`} className="flex items-center gap-2 text-sm">
                      <Dias dias={d.dias} />
                      <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-primary hover:underline" title={`${d.titulo ?? ""} · ${d.etapa ?? ""}`}
                        onClick={() => d.docId && ir(`/documentos/${d.docId}`)}>
                        <span className="font-mono text-xs font-semibold">{d.item}</span> {d.titulo}
                      </button>
                    </li>
                  ))}
                  {p.docs.length > POR_PESSOA && <li className="text-xs text-muted-foreground">e mais {p.docs.length - POR_PESSOA}</li>}
                </ul>
              </div>
            ))}
          </div>
          {semPendencia > 0 && <p className="mt-2 text-xs text-muted-foreground">Outras {semPendencia} pessoas da equipe sem documento parado com elas; ficam fora da pauta.</p>}
        </>)}
    </Secao>
  )
}
