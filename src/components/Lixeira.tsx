// Lixeira de uma coleção (projetos, tarefas, notas): o que foi excluído fica 90 dias em
// dados/_lixeira/<coleção> e volta com o mesmo id pelo Restaurar. Botão + diálogo num componente só.

import { useEffect, useState } from "react"
import { Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import * as api from "@/lib/api"
import type { Base, Colecao } from "@/lib/tipos"
import { Carregando, Vazio } from "./comum"

interface Props<T extends Base> {
  colecao: Colecao
  /** "projetos", "tarefas", "notas": entra no título e nos textos */
  nome: string
  /** o que mostrar de cada item: o título e, se houver, uma linha de detalhe */
  rotulo: (r: T) => string
  detalhe?: (r: T) => string | undefined
  /** o que volta junto, para a descrição (ex.: "tarefas e notas ligadas voltam a aparecer") */
  aviso?: string
}

/** Botão "Lixeira" que abre o diálogo da coleção. */
export function BotaoLixeira<T extends Base>(p: Props<T> & { className?: string }) {
  const [aberta, setAberta] = useState(false)
  return (
    <>
      <Button variant="ghost" size="sm" className={p.className} onClick={() => setAberta(true)} title={`Lixeira de ${p.nome}: o que foi excluído nos últimos 90 dias, com Restaurar`}><Trash2 className="size-4" />Lixeira</Button>
      {aberta && <DialogoLixeira {...p} fechar={() => setAberta(false)} />}
    </>
  )
}

export function DialogoLixeira<T extends Base>({ colecao, nome, rotulo, detalhe, aviso, fechar }: Props<T> & { fechar: () => void }) {
  const atuais = useCentral(s => s[colecao] as unknown as Base[])
  const restaurar = useCentral(s => s.restaurar)
  const [itens, setItens] = useState<{ id: string; excluidoEm: string; registro: T }[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    api.lixeira<T>(colecao).then(l => { if (vivo) setItens(l) }).catch(e => { if (vivo) setErro((e as Error).message) })
    return () => { vivo = false }
  }, [colecao])
  const existe = (id: string) => atuais.some(x => x.id === id)
  return (
    <Dialog open onOpenChange={aberto => !aberto && fechar()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Lixeira de {nome}</DialogTitle>
          <DialogDescription>O que foi excluído fica aqui por 90 dias. Restaurar traz de volta com o mesmo id{aviso ? ` (${aviso})` : ""}.</DialogDescription>
        </DialogHeader>
        {erro ? <Vazio>Não deu para ler a lixeira: {erro}</Vazio>
          : !itens ? <Carregando tipo="tabela" />
            : !itens.length ? <Vazio>Lixeira vazia.</Vazio>
              : (
                <ul className="min-h-0 flex-1 divide-y overflow-y-auto text-sm">
                  {itens.map(x => {
                    const titulo = rotulo(x.registro) || "(sem título)", extra = detalhe?.(x.registro)
                    return (
                      <li key={`${x.id}-${x.excluidoEm}`} className="flex items-center gap-2 py-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold" title={titulo}>{titulo}</p>
                          <p className="text-xs text-muted-foreground">excluído em {new Date(x.excluidoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}{extra && ` · ${extra}`}</p>
                        </div>
                        {existe(x.id)
                          ? <span className="text-xs text-muted-foreground" title="Já existe um registro com este id (foi restaurado ou recriado)">já na lista</span>
                          : <Button size="sm" variant="outline" onClick={async () => { if (await restaurar(colecao, x.id)) { toast.success(`"${titulo}" voltou`); setItens(i => i?.filter(y => y.id !== x.id) ?? null) } }}>Restaurar</Button>}
                      </li>
                    )
                  })}
                </ul>
              )}
      </DialogContent>
    </Dialog>
  )
}
