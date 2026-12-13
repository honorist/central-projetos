// Ponte PC e nuvem (30/11/2026), na tela de Integrações.
// Na nuvem: o master gera a chave e o tópico da campainha (mostrados uma vez, para copiar), quando o PC
// foi visto e os pedidos recentes. No PC: a campainha e a conversa com a nuvem; url, chave e tópico se
// colam em Senhas dos sistemas.

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { AlertTriangle, CheckCircle2, Clock, Copy, KeyRound, Loader2 } from "lucide-react"
import * as api from "@/lib/api"
import { Button } from "@/components/ui/button"
import { confirmar } from "@/lib/confirmar"
import { eMaster } from "@/lib/acesso"
import { haQuanto, textoPcVisto } from "@/lib/ponte"
import { cn } from "@/lib/utils"
import type { ColunaTabela } from "@/lib/tabela"
import { Secao } from "./comum"
import { Tabela } from "./tabela/Tabela"

const agoraMs = () => Date.now()

/** A seção inteira; some enquanto não sabe se está na nuvem ou no PC. */
export function SecaoPonte() {
  const [estado, setEstado] = useState<api.EstadoPonte | null>(null)
  const [erro, setErro] = useState("")
  const [agora, setAgora] = useState(agoraMs)
  const ler = () => api.estadoPonte().then(e => { setEstado(e); setErro(""); setAgora(agoraMs()) }, e => setErro((e as Error).message))
  useEffect(() => {
    ler()
    // só enquanto a tela está aberta (quem está nela já acordou a nuvem)
    const t = setInterval(ler, 30000)
    return () => clearInterval(t)
  }, [])
  if (erro && !estado) return <Secao titulo="Ponte com o PC"><p className="text-sm text-destructive">Não deu para ler a ponte: {erro}</p></Secao>
  if (!estado) return null
  if (estado.modo === "nuvem") {
    return (
      <Secao titulo="Ponte com o PC" acao={<span className="text-xs text-muted-foreground">SAP, Outlook e demandas rodam no PC, só quando você clica</span>}>
        <PonteNuvem estado={estado} agora={agora} aoMudar={ler} />
      </Secao>
    )
  }
  return (
    <Secao titulo="Ponte com a nuvem" acao={<span className="text-xs text-muted-foreground">este PC atende os pedidos feitos na Central da nuvem</span>}>
      <PontePc estado={estado} agora={agora} />
    </Secao>
  )
}

const SITUACAO_PEDIDO: Record<api.PedidoPonte["situacao"], string> = {
  pendente: "aguardando o PC", rodando: "coletando no PC", ok: "ok", erro: "falhou", cancelado: "cancelado",
}

function PonteNuvem({ estado, agora, aoMudar }: { estado: Extract<api.EstadoPonte, { modo: "nuvem" }>; agora: number; aoMudar: () => void }) {
  const [master, setMaster] = useState(false)
  const [gerada, setGerada] = useState<{ chave: string; topico: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => { api.acessoEu().then(u => setMaster(eMaster(u))).catch(() => setMaster(false)) }, [])
  const visto = !!estado.pcVistoEm
  const gerar = async () => {
    if (estado.configurada && !await confirmar({ titulo: "Gerar uma chave nova?", texto: "A chave e o tópico atuais param de valer na hora: o PC só volta a atender depois que você colar os novos lá.", acao: "Gerar nova", perigo: true })) return
    setOcupado(true)
    try {
      setGerada(await api.gerarChavePonte())
      aoMudar()
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }
  // as colunas de tempo mudam com o relógio da tela (agora), por isso refazem a cada leitura
  const colunasPedidos = useMemo<ColunaTabela<api.PedidoPonte>[]>(() => [
    { id: "tarefa", titulo: "Pedido", valor: p => p.rotulo ?? p.tarefa, classe: "font-semibold" },
    {
      id: "situacao", titulo: "Situação", valor: p => SITUACAO_PEDIDO[p.situacao], busca: p => `${SITUACAO_PEDIDO[p.situacao]} ${p.erro ?? ""}`, filtro: true, agrupavel: true,
      exportar: p => `${SITUACAO_PEDIDO[p.situacao]}${p.erro ? `: ${p.erro}` : ""}`,
      celula: p => (
        <span className={cn(p.situacao === "erro" && "text-destructive", p.situacao === "ok" && "text-[var(--marca-verde-escuro)]")}>
          {p.situacao === "pendente" ? <Clock className="mr-1 inline size-3.5" /> : p.situacao === "rodando" ? <Loader2 className="mr-1 inline size-3.5 animate-spin" /> : null}
          {SITUACAO_PEDIDO[p.situacao]}{p.erro && `: ${p.erro}`}
        </span>
      ),
    },
    // o título era "Pedido" duas vezes; "Pedido em" distingue a coluna do nome e do Excel
    { id: "pedido", titulo: "Pedido em", valor: p => p.pedidoEm, descPrimeiro: true, classe: "text-xs text-muted-foreground", celula: p => haQuanto(p.pedidoEm, agora) },
    { id: "fim", titulo: "Fim", valor: p => p.fimEm, descPrimeiro: true, classe: "text-xs text-muted-foreground", celula: p => (p.fimEm ? haQuanto(p.fimEm, agora) : "-") },
  ], [agora])
  const copiar = (texto: string, nome: string) => navigator.clipboard.writeText(texto).then(() => toast.success(`${nome} copiado`), () => toast.error("Não deu para copiar; selecione e copie à mão"))
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className={cn("inline-flex items-center gap-1 font-semibold", visto ? "text-[var(--marca-verde-escuro)]" : "text-[var(--selo-aviso-texto-forte)]")}>
          {visto ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
          {estado.configurada ? textoPcVisto(estado.pcVistoEm, agora) : "sem chave: as fontes do PC ficam puladas aqui"}
        </span>
        {estado.chaveCriadaEm && <span className="text-xs text-muted-foreground">chave gerada em {new Date(estado.chaveCriadaEm).toLocaleString("pt-BR")}</span>}
        {master && (
          <Button size="sm" variant={estado.configurada ? "outline" : "default"} disabled={ocupado} onClick={gerar} className="ml-auto">
            {ocupado ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}{estado.configurada ? "Gerar nova chave" : "Gerar chave"}
          </Button>
        )}
      </div>
      {gerada && (
        <div className="space-y-2 rounded-lg border border-[#F2B705] bg-[var(--selo-aviso-fundo)] p-3">
          <p className="font-semibold text-[var(--selo-aviso-texto-forte)]">Copie agora: a chave e o tópico não aparecem de novo.</p>
          <CampoCopiar rotulo="Endereço desta Central" valor={window.location.origin} aoCopiar={() => copiar(window.location.origin, "Endereço")} />
          <CampoCopiar rotulo="Chave da ponte" valor={gerada.chave} aoCopiar={() => copiar(gerada.chave, "Chave")} secreto />
          <CampoCopiar rotulo="Tópico da campainha" valor={gerada.topico} aoCopiar={() => copiar(gerada.topico, "Tópico")} secreto />
          <p className="text-xs text-muted-foreground">
            No PC: Central local, Configurar, Senhas dos sistemas, linha &quot;Ponte com a nuvem&quot;. Cole o endereço, a chave e o tópico e clique em Guardar.
            Daí em diante, &quot;Atualizar&quot; das fontes do PC aqui toca a campainha e o PC, se estiver ligado, começa em segundos.
          </p>
          <Button size="sm" variant="ghost" onClick={() => setGerada(null)}>Já copiei, esconder</Button>
        </div>
      )}
      {estado.pedidos.length > 0 ? (
        <Tabela id="ponte-pedidos" nome="Pedidos da ponte" linhas={estado.pedidos} colunas={colunasPedidos} chave={p => p.id} ordemPadrao={{ col: "pedido", desc: true }} />
      ) : <p className="text-xs text-muted-foreground">Nenhum pedido ainda.</p>}
      <p className="text-xs text-muted-foreground">
        Sem clique, a nuvem e o PC não conversam (o PC só manda o resultado das coletas dele). O clique toca a campainha;
        se o PC não pegar o pedido em 60 s, aparece &quot;Sem conexão com o PC&quot;. Pedido que o PC pegou e não terminou em 2 h expira com aviso.
      </p>
    </div>
  )
}

function CampoCopiar({ rotulo, valor, aoCopiar, secreto }: { rotulo: string; valor: string; aoCopiar: () => void; secreto?: boolean }) {
  return (
    <label className="flex flex-wrap items-end gap-2">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-2xs text-muted-foreground">{rotulo}</span>
        <input readOnly value={valor} onFocus={e => e.currentTarget.select()} autoComplete="off" spellCheck={false}
          className={cn("h-8 w-full rounded-md border border-input bg-background px-2 text-sm", secreto && "font-mono")} />
      </span>
      <Button type="button" size="sm" variant="outline" onClick={aoCopiar}><Copy className="size-4" />Copiar</Button>
    </label>
  )
}

const SITUACAO_PC: Record<Extract<api.EstadoPonte, { modo: "pc" }>["situacao"], string> = {
  "sem-chave": "desligada",
  conectada: "conectada",
  "fora-do-ar": "nuvem fora do ar ou dormindo; tenta de novo sozinho",
  "chave-recusada": "a nuvem recusou a chave: gere outra lá e grave aqui",
  bloqueada: "a nuvem bloqueou este PC por tentativas erradas; tenta de novo em 15 min",
  "credencial-invalida": "endereço, chave ou tópico inválido",
}
const CAMPAINHA: Record<NonNullable<Extract<api.EstadoPonte, { modo: "pc" }>["campainha"]>, string> = {
  ouvindo: "campainha ligada: um clique na nuvem chega aqui na hora",
  caiu: "campainha caiu (sem internet ou serviço fora); tentando de novo sozinho",
  desligada: "campainha desligada",
}

function PontePc({ estado, agora }: { estado: Extract<api.EstadoPonte, { modo: "pc" }>; agora: number }) {
  if (estado.situacao === "credencial-invalida") {
    return <p className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--selo-aviso-texto-forte)]"><AlertTriangle className="size-4" />{SITUACAO_PC[estado.situacao]}{estado.detalhe && ` (${estado.detalhe})`}</p>
  }
  if (!estado.configurada) {
    return (
      <p className="text-sm text-muted-foreground">
        Desligada. Para ligar: na Central da nuvem, o master gera a chave em Configurar (Ponte com o PC); aqui, cole o endereço dela, a chave e o
        tópico da campainha em Senhas dos sistemas, linha &quot;Ponte com a nuvem&quot;. Sem isso, este PC funciona como sempre.
      </p>
    )
  }
  const ouvindo = estado.campainha === "ouvindo"
  const problemaNuvem = !!estado.ultimaConsultaEm && estado.situacao !== "conectada"
  return (
    <div className="space-y-1.5 text-sm">
      <p className={cn("inline-flex items-center gap-1 font-semibold", ouvindo ? "text-[var(--marca-verde-escuro)]" : "text-[var(--selo-aviso-texto-forte)]")}>
        {ouvindo ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
        {CAMPAINHA[estado.campainha ?? "desligada"]}
      </p>
      {problemaNuvem && <p className="text-xs text-[var(--selo-aviso-texto-forte)]">Nuvem: {SITUACAO_PC[estado.situacao]}{estado.detalhe && ` (${estado.detalhe})`}</p>}
      {estado.url && <p className="text-xs text-muted-foreground">Nuvem: <span className="font-mono">{estado.url}</span></p>}
      <p className="text-xs text-muted-foreground">
        {estado.ultimaConsultaEm ? `Última conversa com a nuvem ${haQuanto(estado.ultimaConsultaEm, agora)}` : "Ainda não conversou com a nuvem (só conversa depois de um clique lá)"}
        {estado.atentoAte && `; atento aos pedidos até ${new Date(estado.atentoAte).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
      </p>
      {estado.ultimoEnvio && (
        <p className={cn("text-xs", estado.ultimoEnvio.ok ? "text-muted-foreground" : "text-destructive")}>
          Último envio: {estado.ultimoEnvio.fonte} {haQuanto(estado.ultimoEnvio.em, agora)}{estado.ultimoEnvio.ok ? ", ok" : `, ${estado.ultimoEnvio.erro ?? "falhou"}`}
        </p>
      )}
      {(estado.pedidos?.length ?? 0) > 0 && <p className="text-xs text-[var(--selo-info-texto)]">Atendendo agora: {estado.pedidos?.join(", ")}</p>}
    </div>
  )
}
