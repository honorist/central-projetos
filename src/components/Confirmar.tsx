// Desenha a pergunta de confirmação da Central (a função confirmar está em lib/confirmar).

import { useEffect, useState } from "react"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { registrarHospede, type Pedido } from "@/lib/confirmar"

/** Montado uma vez (main.tsx): é quem desenha a pergunta. */
export function HospedeConfirmar() {
  const [pedido, setPedido] = useState<Pedido | null>(null)
  useEffect(() => { registrarHospede(setPedido); return () => registrarHospede(null) }, [])
  const fechar = (sim: boolean) => { pedido?.responder(sim); setPedido(null) }
  return (
    <AlertDialog open={!!pedido} onOpenChange={aberto => { if (!aberto) fechar(false) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{pedido?.titulo}</AlertDialogTitle>
          {pedido?.texto && <AlertDialogDescription>{pedido.texto}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => fechar(false)}>Cancelar</AlertDialogCancel>
          <AlertDialogAction className={pedido?.perigo ? "bg-destructive text-white hover:bg-destructive/90" : undefined} onClick={() => fechar(true)}>{pedido?.acao ?? "Confirmar"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
