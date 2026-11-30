// Pergunta de confirmação no padrão da Central, para o que NÃO tem como desfazer (apagar credencial,
// por exemplo). O que tem lixeira não pergunta: exclui na hora e o aviso traz
// "Desfazer". Uso: if (await confirmar({ titulo: "...", texto: "...", acao: "Apagar", perigo: true })) ...
// Quem desenha a pergunta é o HospedeConfirmar (components/Confirmar.tsx), montado uma vez no main.tsx.

export interface Pergunta { titulo: string; texto?: string; acao?: string; perigo?: boolean }
export type Pedido = Pergunta & { responder: (sim: boolean) => void }

let mostrar: ((p: Pedido) => void) | null = null

/** O hospedeiro se registra aqui ao montar (e sai ao desmontar). */
export function registrarHospede(f: ((p: Pedido) => void) | null) { mostrar = f }

/** Abre a pergunta e devolve a resposta. Sem hospedeiro montado, não confirma nada. */
export function confirmar(p: Pergunta): Promise<boolean> {
  return new Promise(responder => { if (mostrar) mostrar({ ...p, responder }); else responder(false) })
}
