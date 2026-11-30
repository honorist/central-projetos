// Links únicos das coisas que aparecem em mais de uma tela. Quem mostra um número de RC, pedido,
// FAST, OS do Zeev, documento ou o nome de um projeto usa estes componentes: o destino é sempre
// o mesmo e o clique não dispara o clique da linha em volta.

import type { ReactNode } from "react"
import { useCentral } from "@/store/useCentral"
import { projetoDoPep, rotaDoc, rotaFast, rotaPedido, rotaProjeto, rotaRc, rotaZeev } from "@/lib/links"
import { cn } from "@/lib/utils"

export function Elo({ rota, title, className, children }: { rota: string; title?: string; className?: string; children: ReactNode }) {
  return <a href={`#${rota}`} data-linha title={title} className={cn("hover:text-primary hover:underline", className)} onClick={e => e.stopPropagation()}>{children}</a>
}

type Props = { className?: string; children?: ReactNode }

export const LinkRc = ({ rc, className, children }: Props & { rc: string }) =>
  <Elo rota={rotaRc(rc)} title={`Abrir a RC ${rc}`} className={className}>{children ?? rc}</Elo>

export const LinkPedido = ({ pedido, className, children }: Props & { pedido: string }) =>
  <Elo rota={rotaPedido(pedido)} title={`Abrir o pedido ${pedido}`} className={className}>{children ?? pedido}</Elo>

export const LinkFast = ({ numero, className, children }: Props & { numero: string | number }) =>
  <Elo rota={rotaFast(numero)} title={`Abrir o FAST #${numero} em Estudos`} className={className}>{children ?? `FAST #${numero}`}</Elo>

export const LinkZeev = ({ id, className, children }: Props & { id: string | number }) =>
  <Elo rota={rotaZeev(id)} title={`Abrir a solicitação #${id} do Zeev aqui na Central`} className={className}>{children ?? `#${id}`}</Elo>

export const LinkDoc = ({ docId, className, children }: Props & { docId: string | number; children: ReactNode }) =>
  <Elo rota={rotaDoc(docId)} title="Abrir o documento" className={className}>{children}</Elo>

/** Nome do projeto que leva à página dele (sub: a seção, ex.: "financeiro"). */
export function LinkProjeto({ id, sub, className, children }: Props & { id: string; sub?: string }) {
  const nome = useCentral(s => s.projetos.find(p => p.id === id)?.nome)
  return <Elo rota={rotaProjeto(id, sub)} title={`Abrir o projeto${nome ? ` ${nome}` : ""}`} className={className}>{children ?? nome ?? "projeto"}</Elo>
}

/** O projeto dono do PEP, como link; PEP sem projeto na Central mostra só o texto recebido. */
export function LinkProjetoDoPep({ pep, sub, className, children }: Props & { pep?: string; sub?: string }) {
  const p = useCentral(s => projetoDoPep(s.projetos, pep))
  if (!p) return <>{children ?? null}</>
  return <Elo rota={rotaProjeto(p.id, sub)} title={`Abrir o projeto ${p.nome}`} className={className}>{children ?? p.nome}</Elo>
}

/** Lista de RCs ou de pedidos separada por vírgula, cada número com o seu link. */
export function ListaLinks({ tipo, numeros }: { tipo: "rc" | "pedido"; numeros: string[] }) {
  return <>{numeros.map((n, i) => <span key={n}>{i > 0 && ", "}{tipo === "rc" ? <LinkRc rc={n} /> : <LinkPedido pedido={n} />}</span>)}</>
}
