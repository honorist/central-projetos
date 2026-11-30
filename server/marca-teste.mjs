// Arquivos da marca nos testes. A marca fica em config/marca, fora do repositório:
// - imagens (logo, arte do report, fotos da apresentação): uma pasta temporária com PNGs de 1 px;
// - modelos xlsx (precisam das abas e células reais): os de config/central.json, se existirem neste PC;
//   sem eles, os testes que dependem dos modelos são pulados (temModelosReais).

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CAMINHO_PADRAO, definirConfig, lerConfig, obterConfig } from "./config.mjs"

const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64")
const IMAGENS = ["logo", "logoBranco", "icone", "reportLogo", "reportCapa", "reportFolhaContorno", "reportFolhaEscura", "reportSelo"]
// fotos que a apresentação FEL desenha (server/apresentacao-fel.mjs), com o fotos.json de nomes e legendas
const FOTOS_JSON = {
  capa: "capa.png", porQue: "porque.jpg", configuracao: "configuracao.png", encerramento: "encerramento.jpg",
  alternativa: [["alternativa-1.jpg", "Legenda da alternativa 1"], ["alternativa-2.jpg", "Legenda da alternativa 2"]],
  etapas: [[["etapa1.jpg", 0.5, "Legenda da etapa 1"]], [["etapa2.jpg", 0.5, "Legenda da etapa 2"]], [["etapa3-a.jpg", 0.3, "Legenda 3a"], ["etapa3-b.jpg", 0.5, "Legenda 3b"]]],
}
const FOTOS = [FOTOS_JSON.capa, FOTOS_JSON.porQue, FOTOS_JSON.configuracao, FOTOS_JSON.encerramento, ...FOTOS_JSON.alternativa.map(x => x[0]), ...FOTOS_JSON.etapas.flat().map(x => x[0])]
const MODELOS = ["modeloAppOficial", "modeloAppPasta", "modeloAtaImplantacao"]

/** Marca do config/central.json deste PC com os modelos xlsx presentes, ou null (repositório sem a marca). */
function marcaReal() {
  if (!fs.existsSync(CAMINHO_PADRAO)) return null
  try {
    const { marca } = lerConfig(CAMINHO_PADRAO)
    return MODELOS.every(k => marca.arquivos?.[k] && fs.existsSync(path.join(marca.pasta, marca.arquivos[k]))) ? marca : null
  } catch { return null }
}

/** Os modelos xlsx reais estão neste PC (sem eles, os testes dos modelos são pulados). */
export const temModelosReais = () => marcaReal() !== null

/**
 * Troca a configuração dos testes: imagens falsas numa pasta temporária e, se houver, os modelos reais
 * (copiados para a mesma pasta, com os nomes da configuração de exemplo). Devolve a pasta.
 */
export function usarMarcaDeTeste() {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "central-marca-"))
  const arquivos = {}
  for (const k of IMAGENS) { arquivos[k] = `${k}.png`; fs.writeFileSync(path.join(pasta, arquivos[k]), PNG_1PX) }
  fs.mkdirSync(path.join(pasta, "fotos"))
  for (const f of FOTOS) fs.writeFileSync(path.join(pasta, "fotos", f), PNG_1PX)
  fs.writeFileSync(path.join(pasta, "fotos", "fotos.json"), JSON.stringify(FOTOS_JSON))
  arquivos.apresentacao = "fotos"
  const real = marcaReal()
  for (const k of MODELOS) {
    arquivos[k] = `${k}.xlsx`
    if (real) fs.copyFileSync(path.join(real.pasta, real.arquivos[k]), path.join(pasta, arquivos[k]))
  }
  definirConfig({ ...obterConfig(), marca: { pasta, arquivos } })
  return pasta
}
