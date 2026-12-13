// Link do Outlook na web (12/12/2026): abre a janela de escrever com Para, Cc, Assunto e o texto do email.
// Só abre a janela para o usuário revisar; nada é enviado. Serve na Central da nuvem, onde o rascunho no
// Outlook do PC não existe.

const BASE = "https://outlook.office.com/mail/deeplink/compose"

/** Tamanho máximo do link: acima dele o texto sai do link e vai copiado. Escolha, não medida (conferir no uso). */
export const LIMITE_URL = 7000

/** "a@x.com ; b@y.com;" vira "a@x.com;b@y.com". */
const enderecos = (s?: string) => (s ?? "").split(";").map(e => e.trim()).filter(Boolean).join(";")

function montar(campos: [string, string][]) {
  const p = new URLSearchParams(campos.filter(([, v]) => v !== ""))
  // espaço como %20, não "+": o "+" de verdade já sai como %2B
  return `${BASE}?${p.toString().replace(/\+/g, "%20")}`
}

/** Link de escrever no Outlook na web (quebra de linha no assunto vira espaço, só no link); `semCorpo` quando o texto não coube e ficou de fora. */
export function linkComposicao(d: { para?: string; cc?: string; assunto: string; texto: string }): { url: string; semCorpo: boolean } {
  const campos: [string, string][] = [["to", enderecos(d.para)], ["cc", enderecos(d.cc)], ["subject", d.assunto.replace(/\r\n|\r|\n/g, " ")]]
  const url = montar([...campos, ["body", d.texto]])
  if (url.length <= LIMITE_URL || !d.texto) return { url, semCorpo: false }
  return { url: montar(campos), semCorpo: true }
}

/**
 * O clique do botão: abre o link já, dentro do clique (o bloqueador de pop-up não barra), e registra uma vez. Só
 * com o texto fora do link copia o corpo para colar; se a cópia falhar, o link segue aberto e `avisar(false)`.
 */
export async function abrirOutlookWeb(
  d: { para?: string; cc?: string; assunto: string; texto: string },
  f: { abrir: (url: string) => void; copiar: () => Promise<void>; registrar: () => void; avisar: (copiou: boolean) => void },
): Promise<void> {
  const { url, semCorpo } = linkComposicao(d)
  f.abrir(url)
  f.registrar()
  if (!semCorpo) return
  try {
    await f.copiar()
    f.avisar(true)
  } catch {
    f.avisar(false)
  }
}
