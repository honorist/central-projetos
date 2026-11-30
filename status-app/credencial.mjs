// Senha do GreenDocs da pessoa, guardada protegida pelo Windows (DPAPI: só abre no
// usuário Windows dela, nesse PC). Nunca em texto puro em arquivo, nunca na linha de
// comando (vai pelo ambiente do processo do PowerShell).

import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"

const ps = (script, env) => new Promise((ok, falha) =>
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, ...env }, windowsHide: true, timeout: 30000 },
    (err, out, errOut) => (err ? falha(new Error(String(errOut || err.message).trim())) : ok(String(out).trim()))))

export function criarCredencial(pasta) {
  const arq = path.join(pasta, "credenciais.json")
  return {
    async salvar(email, senha) {
      const protegida = await ps("ConvertTo-SecureString -String $env:SE_SENHA -AsPlainText -Force | ConvertFrom-SecureString", { SE_SENHA: senha })
      await fs.mkdir(pasta, { recursive: true })
      await fs.writeFile(arq, JSON.stringify({ email, senha: protegida, salvaEm: new Date().toISOString() }), "utf8")
    },
    async ler() {
      let c
      try { c = JSON.parse(await fs.readFile(arq, "utf8")) } catch { return null }
      // sai em base64 (UTF-8): a saída do PowerShell estraga acentos
      const senha = await ps("$s = ConvertTo-SecureString $env:SE_PROT; $t = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)); [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t))", { SE_PROT: c.senha })
        .then(b64 => Buffer.from(b64, "base64").toString("utf8"))
        .catch(() => null)
      return senha ? { email: c.email, senha } : null
    },
    async email() {
      try { return JSON.parse(await fs.readFile(arq, "utf8")).email ?? null } catch { return null }
    },
    async apagar() { await fs.rm(arq, { force: true }) },
  }
}
