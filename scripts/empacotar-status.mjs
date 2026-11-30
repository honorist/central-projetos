// Monta o app "Status Engenharia" para mandar a outra pessoa: distribuir/StatusEngenharia.zip.
// Dentro: node.exe (cópia do Node deste PC, ela não instala nada), app.mjs (servidor + coleta
// num arquivo só), web/ (a tela), a lista inicial de nomes e os atalhos de abrir e fechar.
// Uso: node scripts/empacotar-status.mjs

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { lerEquipeArquivo } from "../server/equipe-status.mjs"
import { arquivoMarca, obterConfig } from "../server/config.mjs"

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const MONTAGEM = path.join(os.tmpdir(), "status-engenharia-montagem", "StatusEngenharia") // fora do OneDrive
const ZIP = path.join(RAIZ, "distribuir", "StatusEngenharia.zip")
const passo = m => console.log(`- ${m}`)

fs.rmSync(path.dirname(MONTAGEM), { recursive: true, force: true })
fs.mkdirSync(MONTAGEM, { recursive: true })

passo("tela (vite build)")
execFileSync(process.execPath, [path.join(RAIZ, "node_modules", "vite", "bin", "vite.js"), "build", "-c", "vite.status.config.ts", "--logLevel", "warn"], { cwd: RAIZ, stdio: "inherit" })
fs.cpSync(path.join(RAIZ, "status-app", "web"), path.join(MONTAGEM, "web"), { recursive: true })

passo("servidor (esbuild, um arquivo só)")
await build({
  entryPoints: [path.join(RAIZ, "status-app", "servidor.mjs")],
  outfile: path.join(MONTAGEM, "app.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node20", logLevel: "warning",
  // pacotes CommonJS (pptxgenjs e dependências) dentro de um módulo ESM precisam de require
  banner: { js: 'import { createRequire as __criarRequire } from "node:module"; const require = __criarRequire(import.meta.url);' },
})

// o cálculo do Status Engenharia vem do MCP do GreenDocs (mcps.greendocs) num arquivo à parte, ao lado do app:
// o servidor carrega pelo nome que vai na configuração reduzida (motor)
passo("cálculo do Status Engenharia (esbuild, do MCP do GreenDocs)")
const MOTOR = "motor-status.mjs"
await build({
  entryPoints: [path.join(obterConfig().mcps.greendocs, "status_engenharia.mjs")],
  outfile: path.join(MONTAGEM, MOTOR),
  bundle: true, platform: "node", format: "esm", target: "node20", logLevel: "warning",
  banner: { js: 'import { createRequire as __criarRequire } from "node:module"; const require = __criarRequire(import.meta.url);' },
})

passo("lista inicial de nomes (a mesma da Central hoje; depois cada um edita a sua)")
fs.writeFileSync(path.join(MONTAGEM, "equipe-padrao.json"), JSON.stringify(await lerEquipeArquivo(path.join(RAIZ, "dados", "equipe-status.json")), null, 1), "utf8")

passo("configuração reduzida (só o endereço do GreenDocs e os nomes que o cálculo usa; sem pastas, MCPs nem chaves)")
const cfg = obterConfig()
// logo do slide: o da marca (config/marca), copiado ao lado do app; sem ele, o slide sai sem logo
let logo
try { logo = "logo" + path.extname(arquivoMarca("logo")); fs.copyFileSync(arquivoMarca("logo"), path.join(MONTAGEM, logo)) } catch (e) { logo = undefined; console.warn(`  sem logo no slide: ${e.message}`) }
fs.writeFileSync(path.join(MONTAGEM, "config-status.json"), JSON.stringify({
  empresa: { nome: cfg.empresa.nome, sigla: cfg.empresa.sigla, padrao: cfg.empresa.padrao },
  pessoas: { eu: cfg.pessoas.eu },
  sistemas: { greendocs: cfg.sistemas.greendocs },
  motor: MOTOR,
  logo,
}, null, 1), "utf8")

passo(`node.exe (${process.version})`)
fs.copyFileSync(process.execPath, path.join(MONTAGEM, "node.exe"))

const abrir = `' Abre o Status Engenharia: liga o programa sem janela e abre o navegador.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = pasta
sh.Run """" & pasta & "\\node.exe"" """ & pasta & "\\app.mjs""", 0, False
WScript.Sleep 2000
sh.Run "http://127.0.0.1:4320"
`
const fechar = `' Fecha o Status Engenharia (o programa que fica ligado sem janela).
Set fso = CreateObject("Scripting.FileSystemObject")
exe = LCase(fso.GetParentFolderName(WScript.ScriptFullName) & "\\node.exe")
Set wmi = GetObject("winmgmts:\\\\.\\root\\cimv2")
For Each p In wmi.ExecQuery("SELECT * FROM Win32_Process WHERE Name = 'node.exe'")
  If Not IsNull(p.ExecutablePath) Then
    If LCase(p.ExecutablePath) = exe Then p.Terminate
  End If
Next
MsgBox "Status Engenharia fechado.", 64, "Status Engenharia"
`
const leiaMe = `STATUS ENGENHARIA

1. Descompacte esta pasta num lugar fixo (por exemplo, Documentos).
2. Dê dois cliques em "Abrir Status Engenharia".
3. Na primeira vez, entre com o seu e-mail e a sua senha do GreenDocs.
   A senha fica guardada só neste computador, protegida pelo Windows.
4. Clique em Atualizar. A primeira vez demora (lê todos os documentos);
   as próximas são bem mais rápidas.
5. "Equipe (nomes)" mostra quem entra no quadro: inclua ou tire pessoas.
6. "Baixar slide" baixa o PowerPoint; "Apresentar" mostra em tela cheia.

Se trocar a senha do GreenDocs, o programa pede a nova sozinho.
Para desligar, dois cliques em "Fechar Status Engenharia".
Nada é alterado no GreenDocs: o programa só lê.
`
// .vbs e .txt em ANSI/CRLF para o Windows ler acentos e quebras certo
const ansi = t => Buffer.from(t.replace(/\r?\n/g, "\r\n"), "latin1")
fs.writeFileSync(path.join(MONTAGEM, "Abrir Status Engenharia.vbs"), ansi(abrir))
fs.writeFileSync(path.join(MONTAGEM, "Fechar Status Engenharia.vbs"), ansi(fechar))
fs.writeFileSync(path.join(MONTAGEM, "LEIA-ME.txt"), ansi(leiaMe))

passo("zip")
fs.mkdirSync(path.dirname(ZIP), { recursive: true })
fs.rmSync(ZIP, { force: true })
execFileSync("powershell.exe", ["-NoProfile", "-Command", `Compress-Archive -Path '${MONTAGEM}' -DestinationPath '${ZIP}' -CompressionLevel Optimal`], { stdio: "inherit" })
console.log(`Pronto: ${ZIP} (${(fs.statSync(ZIP).size / 1048576).toFixed(1)} MB)`)
