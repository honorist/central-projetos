// Prévia do report mensal na tela: gera o PPTX numa pasta temporária (fora do OneDrive e da
// pasta Report Mensal) e o PowerPoint deste PC exporta cada slide como PNG. Fora do Windows (a nuvem,
// 03/12/2026: "spawn powershell.exe ENOENT"), o LibreOffice converte para PDF e o pdftoppm tira as imagens. A tela mostra as
// imagens; baixar o PPTX de verdade é outro botão. Prévias com mais de 1 hora são apagadas.

import crypto from "node:crypto"
import { execFile } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { gerarReportCliente } from "./report-mensal.mjs"

export const PASTA_PREVIA = path.join(os.tmpdir(), "central-previa")
const RE_ID = /^[a-f0-9]{12}$/
const UMA_HORA = 3600000

// O caminho vai pelo ambiente, nunca no texto do script. O PowerPoint pode estar aberto pelo
// usuário: só fecha se não sobrou nenhuma apresentação aberta.
const SCRIPT = `$ErrorActionPreference = 'Stop'
$pp = New-Object -ComObject PowerPoint.Application
try {
  $p = $pp.Presentations.Open($env:CP_ARQ, $true, $false, $false)
  $i = 1
  foreach ($s in $p.Slides) { $s.Export((Join-Path $env:CP_SAIDA ("slide" + $i + ".png")), "PNG", 3200, 1801); $i++ }
  $p.Close()
} finally { if ($pp.Presentations.Count -eq 0) { $pp.Quit() } }`

const executarPadrao = (cmd, args, opcoes) => new Promise((ok, falha) => execFile(cmd, args, { windowsHide: true, timeout: 180000, ...opcoes },
  (err, _out, errOut) => (err ? falha(Object.assign(new Error(String(errOut || err.message).trim().split(/\r?\n/)[0]), { code: err.code })) : ok())))

/** Cada slide do PPTX vira saida/slide<N>.png. */
export async function exportarSlides(arquivo, saida, { plataforma = process.platform, executar = executarPadrao } = {}) {
  if (plataforma === "win32") {
    try {
      await executar("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", SCRIPT], { env: { ...process.env, CP_ARQ: arquivo, CP_SAIDA: saida } })
    } catch (e) { throw new Error(`PowerPoint não gerou a prévia: ${e.message}`) }
    return
  }
  const pdf = path.join(saida, `${path.parse(arquivo).name}.pdf`)
  try {
    // perfil do LibreOffice na pasta da prévia: o HOME do contêiner pode não ser gravável
    await executar("soffice", ["--headless", `-env:UserInstallation=file://${path.join(saida, "lo")}`, "--convert-to", "pdf", "--outdir", saida, arquivo], {})
    await executar("pdftoppm", ["-png", "-r", "110", pdf, path.join(saida, "pag")], {})
  } catch (e) {
    if (e.code === "ENOENT") throw new Error("Este servidor não tem o LibreOffice para gerar a prévia: baixe a apresentação pelo botão do PPTX")
    throw new Error(`A prévia não foi gerada: ${e.message}`)
  }
  // o pdftoppm numera pag-1.png ou pag-01.png (zeros conforme o total)
  for (const n of fs.readdirSync(saida)) {
    const m = /^pag-0*(\d+)\.png$/.exec(n)
    if (m) fs.renameSync(path.join(saida, n), path.join(saida, `slide${Number(m[1])}.png`))
  }
}

export function limparPrevias(agora = Date.now()) {
  let nomes = []
  try { nomes = fs.readdirSync(PASTA_PREVIA) } catch { return }
  for (const n of nomes) {
    const dir = path.join(PASTA_PREVIA, n)
    try { if (agora - fs.statSync(dir).mtimeMs > UMA_HORA) fs.rmSync(dir, { recursive: true, force: true }) } catch { /* outra prévia em uso */ }
  }
}

/** Gera a prévia; devolve { id, slides } (número de imagens). */
export async function gerarPrevia(dados, opcoes = {}) {
  limparPrevias()
  const id = crypto.randomBytes(6).toString("hex")
  const dir = path.join(PASTA_PREVIA, id)
  fs.mkdirSync(dir, { recursive: true })
  const arquivo = await gerarReportCliente(dados, { ...opcoes, raiz: dir })
  await exportarSlides(arquivo, dir)
  const slides = fs.readdirSync(dir).filter(n => /^slide\d+\.png$/i.test(n)).length
  if (!slides) throw new Error("Nenhum slide foi exportado para a prévia")
  return { id, slides }
}

/** Caminho da imagem do slide n da prévia (ou null se id ou n não valem). */
export function imagemPrevia(id, n) {
  if (!RE_ID.test(String(id)) || !/^\d{1,3}$/.test(String(n))) return null
  return path.join(PASTA_PREVIA, id, `slide${Number(n)}.png`)
}
