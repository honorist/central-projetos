// Status do OneDrive de cada item de uma pasta (só na nuvem, no PC, sincronizando, erro), lido do Windows
// pela propriedade System.StorageProviderState (a mesma que pinta os ícones do Explorer) e pelos atributos
// do arquivo (para saber o que é só nuvem sem baixar nada). Lido pelo PowerShell, com o caminho na variável
// de ambiente (sem montar texto de comando com nome de arquivo) e a saída em JSON UTF-8.

import { execFile } from "node:child_process"

// valores do Windows para System.StorageProviderState
const ESTADOS = { 1: "nuvem", 2: "local", 3: "fixo", 4: "sincronizando", 5: "sincronizando", 6: "sincronizando", 7: "erro", 8: "aviso", 9: "excluido", 10: "erro", 11: "sincronizando" }
const ATRIB_SO_NUVEM = 0x400000 | 0x40000 | 0x1000 // RECALL_ON_DATA_ACCESS, RECALL_ON_OPEN, OFFLINE

const UM_NIVEL = String.raw`[Console]::OutputEncoding=[Text.Encoding]::UTF8
$f = (New-Object -ComObject Shell.Application).Namespace($env:CENTRAL_PASTA)
$o = @{}
if ($f) { foreach ($i in $f.Items()) { try { $o[[IO.Path]::GetFileName($i.Path)] = [int]$i.ExtendedProperty('System.StorageProviderState') } catch {} } }
$o | ConvertTo-Json -Compress`

const TUDO = String.raw`[Console]::OutputEncoding=[Text.Encoding]::UTF8
@(Get-ChildItem -LiteralPath $env:CENTRAL_PASTA -Recurse -File -Force -ErrorAction SilentlyContinue | ForEach-Object { @($_.FullName, [int64]$_.Attributes.value__) }) | ConvertTo-Json -Compress`

function powershell(script, pasta, timeout = 30000) {
  return new Promise((ok, falha) =>
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, timeout, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, CENTRAL_PASTA: pasta } },
      (e, out) => (e ? falha(new Error("Não deu para ler o status do OneDrive.")) : ok(out.trim()))))
}

/** Estado da sincronização de cada item da pasta (um nível): { nome: "nuvem" | "local" | "fixo" | "sincronizando" | "erro" | ... }. */
export async function statusPasta(dir) {
  const texto = await powershell(UM_NIVEL, dir)
  const bruto = texto ? JSON.parse(texto) : {}
  return Object.fromEntries(Object.entries(bruto).map(([nome, v]) => [nome, ESTADOS[v] ?? null]).filter(([, v]) => v))
}

/** Caminhos (completos) dos arquivos da pasta, em todos os níveis, que estão só na nuvem: abrir ou ler baixaria. */
export async function soNaNuvem(dir) {
  const texto = await powershell(TUDO, dir, 120000)
  const bruto = texto ? JSON.parse(texto) : []
  // ConvertTo-Json junta um par só num array simples
  const pares = Array.isArray(bruto[0]) ? bruto : bruto.length === 2 && typeof bruto[0] === "string" ? [bruto] : []
  return new Set(pares.filter(([, a]) => Number(a) & ATRIB_SO_NUVEM).map(([c]) => c.toLowerCase()))
}
