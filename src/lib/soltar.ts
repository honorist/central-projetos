// Peças do arrastar e soltar arquivo (do Explorer ou do Outlook) usadas pela página do projeto e pela aba Arquivos.

/** O arrasto traz arquivo (e não cartão, texto ou link)? */
export const temArquivo = (e: React.DragEvent) => e.dataTransfer.types.includes("Files")

/** Conteúdo do arquivo em base64, para mandar ao servidor. */
export const paraBase64 = (f: File) => new Promise<string>((ok, falha) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(",")[1] ?? "")
  r.onerror = () => falha(r.error ?? new Error("Não deu para ler o arquivo"))
  r.readAsDataURL(f)
})
