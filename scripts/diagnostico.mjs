// Diagnóstico deste PC: o que a Central precisa para rodar aqui, item por item (Node, pasta de
// dados, MCPs vizinhos, cscript 32 bits e SAP GUI, Outlook clássico, senhas no cofre, tarefas do
// Windows, porta, disco, OneDrive, memória, Claude). Só leitura.
// Botão "Diagnóstico deste PC" em Integrações, ou: node scripts/diagnostico.mjs
// O resultado fica também em dados/_pcs/<PC>-diagnostico.json, para ver de outro PC.

import { execFile } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { obterConfig } from "../server/config.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const RAIZ = path.resolve(AQUI, "..")
const LOCAL = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos")
const WINDIR = process.env.WINDIR ?? path.join(process.env.SystemDrive ?? "C:", path.sep, "Windows")

const rodar = (cmd, args) => new Promise(ok => execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, out) => ok(err ? null : String(out))))
const existe = p => { try { fs.accessSync(p); return true } catch { return false } }
const processoAberto = async nome => new RegExp(nome.replace(".", "\\."), "i").test((await rodar("tasklist", ["/FI", `IMAGENAME eq ${nome}`, "/NH"])) ?? "")
const portaOcupada = porta => new Promise(ok => {
  const s = net.connect({ host: "127.0.0.1", port: porta })
  s.once("connect", () => { s.destroy(); ok(true) })
  s.once("error", () => ok(false))
  s.setTimeout(2000, () => { s.destroy(); ok(false) })
})
/** Valor de uma chave do registro (nome vazio = valor padrão); null se não existir. */
const regValor = async (chave, nome) => {
  const out = await rodar("reg", nome ? ["query", chave, "/v", nome] : ["query", chave, "/ve"])
  return out ? (/REG_\w+\s+(.+)/.exec(out)?.[1].trim() ?? null) : null
}

/**
 * cofre: resumo do cofre ({ sistemas: [{ id, rotulo, completo }] }), quando chamado pelo servidor.
 * Devolve { pc, quando, ok, falhas, itens: [{ nome, ok, detalhe, dica? }] }; ok=null é "não se aplica / não deu para saber".
 */
export async function diagnosticar({ dados, cofre, porta = Number(process.env.PORT ?? 4310) } = {}) {
  const itens = []
  const item = (nome, ok, detalhe, dica) => itens.push({ nome, ok, detalhe, ...(ok === false && dica ? { dica } : {}) })

  const versao = Number(process.version.slice(1).split(".")[0])
  item("Node.js", versao >= 20, process.version, "instale o Node 20 ou mais novo em https://nodejs.org")
  item("Pasta de dados", !!dados && existe(dados), dados ?? "(não informada)", "a pasta dados não está sincronizada pelo OneDrive")

  // pastas vizinhas: os MCPs que os coletores usam (mcps da configuração)
  const mcps = obterConfig().mcps
  for (const [nome, dir, arq] of [["MCP SAP (sap.js)", mcps.sap, "sap.js"], ["MCP Outlook (outlook.js)", mcps.outlook, "outlook.js"], ["MCP Zeev (session.mjs)", mcps.zeev, "session.mjs"], ["MCP GreenDocs (status_engenharia.mjs)", mcps.greendocs, "status_engenharia.mjs"]]) {
    const p = path.join(dir, arq)
    item(nome, existe(p), p, `sincronize a pasta ${path.dirname(dir)} pelo OneDrive`)
  }
  item("Playwright do Zeev", existe(path.join(mcps.zeev, "node_modules", "playwright")), `node_modules de ${mcps.zeev}`, `rode npm install em ${mcps.zeev} e npx playwright install chromium`)
  item("Sessão do Zeev", existe(path.join(LOCAL, "zeev-sessao.json")) || existe(path.join(mcps.zeev, "zeev-sessao.json")), path.join(LOCAL, "zeev-sessao.json"), `rode node login-manual.mjs em ${mcps.zeev}`)

  // SAP: motor em cscript de 32 bits + SAP GUI com scripting ligado
  item("cscript 32 bits (SAP)", existe(path.join(WINDIR, "SysWOW64", "cscript.exe")), path.join(WINDIR, "SysWOW64", "cscript.exe"), "Windows sem a camada de 32 bits: o motor do SAP não roda")
  const sapgui = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter(Boolean).map(b => path.join(b, "SAP", "FrontEnd", "SAPgui", "saplogon.exe")).find(existe)
  item("SAP GUI instalado", !!sapgui, sapgui ?? "saplogon.exe não encontrado em Program Files", "sem SAP GUI neste PC: deixe a coleta do SAP para o outro PC")
  if (sapgui) {
    const scripting = await regValor("HKCU\\Software\\SAP\\SAPGUI Front\\SAP Frontend Server\\Security", "UserScripting")
    item("SAP GUI Scripting ligado", scripting === null ? null : /1$/.test(scripting), scripting === null ? "chave do registro não encontrada (o padrão do SAP GUI é ligado)" : `UserScripting = ${scripting}`, "no SAP Logon: Opções > Acessibilidade e scripts > Scripts > Ativar scripts")
    // fechado não é falha (a coleta loga sozinha): ok=null quando não está aberto
    item("SAP Logon aberto agora", (await processoAberto("saplogon.exe")) || null, "a coleta loga sozinha pelo cofre se não estiver")
  }

  // Outlook clássico (o novo Outlook não tem COM)
  const outlookCom = await regValor("HKLM\\SOFTWARE\\Classes\\Outlook.Application\\CurVer", "")
  item("Outlook clássico (COM)", outlookCom !== null, outlookCom ?? "Outlook.Application não registrado", "o novo Outlook não tem COM: instale o Outlook clássico do Office")
  item("Outlook aberto agora", (await processoAberto("OUTLOOK.EXE")) || null, "com ele fechado a coleta abre um sem janela a cada 1 h") // fechado não é falha

  // senhas
  if (cofre?.sistemas) for (const s of cofre.sistemas) item(`Senha no cofre: ${s.rotulo}`, s.completo, s.completo ? "guardada" : "faltando", "grave em Integrações > Senhas dos sistemas")
  else item("Cofre de senhas", existe(path.join(LOCAL, "credenciais.json")), path.join(LOCAL, "credenciais.json"), "grave as senhas em Integrações > Senhas dos sistemas")

  // tarefas do Windows
  for (const t of ["Central de Projetos - servidor", "Central de Projetos - coleta"]) {
    const out = await rodar("schtasks", ["/Query", "/TN", t, "/FO", "LIST"])
    item(`Tarefa do Windows: ${t.split(" - ")[1]}`, !!out, out ? (/(Pronto|Ready|Em execu\S*|Running)/i.exec(out)?.[1] ?? "registrada") : "não registrada", "rode powershell -File scripts/instalar-tarefas.ps1")
  }

  // porta, disco, OneDrive, memória
  item(`Porta ${porta}`, await portaOcupada(porta), "alguém escutando (a Central)", "a Central não está no ar neste PC")
  try {
    const st = fs.statfsSync(dados && existe(dados) ? dados : RAIZ)
    const gb = Math.round(st.bavail * st.bsize / 1e8) / 10
    item("Espaço livre no disco", gb >= 5, `${gb} GB`, "menos de 5 GB livres")
  } catch { item("Espaço livre no disco", null, "não deu para medir") }
  const noOneDrive = /onedrive/i.test(RAIZ)
  item("OneDrive", noOneDrive ? await processoAberto("OneDrive.exe") : null, noOneDrive ? "pasta da Central dentro do OneDrive" : "pasta da Central fora do OneDrive", "OneDrive fechado: os dados não chegam ao outro PC")
  item("Memória livre", os.freemem() > 2 * 2 ** 30, `${Math.round(os.freemem() / 2 ** 30 * 10) / 10} de ${Math.round(os.totalmem() / 2 ** 30)} GB`, "com menos de 2 GB livres o Zeev lê menos formulários e o Windows pode matar o Chrome")

  // Claude
  const claude = [path.join(os.homedir(), ".local", "bin", "claude.exe"), path.join(process.env.APPDATA ?? "", "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")].find(existe)
  item("Claude Code (atas e sugestões de resposta)", !!claude, claude ?? "claude.exe não encontrado", "instale o Claude Code (npm install -g @anthropic-ai/claude-code)")

  const resultado = { pc: os.hostname(), quando: new Date().toISOString(), ok: itens.every(i => i.ok !== false), falhas: itens.filter(i => i.ok === false).length, itens }
  if (dados) {
    try {
      const dir = path.join(dados, "_pcs")
      fs.mkdirSync(dir, { recursive: true })
      const arq = path.join(dir, `${resultado.pc}-diagnostico.json`)
      fs.writeFileSync(`${arq}.tmp`, JSON.stringify(resultado, null, 1))
      fs.renameSync(`${arq}.tmp`, arq)
    } catch { /* o resultado volta mesmo assim */ }
  }
  return resultado
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await diagnosticar({ dados: process.env.CENTRAL_DADOS ?? path.join(RAIZ, "dados") })
  for (const i of r.itens) console.log(`${i.ok === false ? "FALHA" : i.ok === null ? "  ?  " : " ok  "} ${i.nome}: ${i.detalhe}${i.dica ? `  -> ${i.dica}` : ""}`)
  console.log(`\n${r.falhas ? `${r.falhas} item(ns) com falha` : "tudo certo"} em ${r.pc}`)
}
