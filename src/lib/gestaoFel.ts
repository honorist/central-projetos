// Gestão FEL de um estudo (fases, entregáveis, EAP, equipe, CAPEX), servida pela própria Central em /fel/,
// numa janela própria por FAST. Os dados ficam em dados/gestaofel/fel_f<numero>.json.
// Um lugar só para o endereço: o menu, o botão do estudo e a busca abrem a mesma janela.

import { config, type ConfigPublica } from "./configPublica"

export type EstudoDestaque = NonNullable<ConfigPublica["gestaoFel"]>

/** O estudo com atalho direto no menu e na busca (gestaoFel.projeto da configuração), ou null. */
export function estudoDestaque(cfg: ConfigPublica = config()): EstudoDestaque | null {
  return cfg.gestaoFel ?? null
}

export function janelaGestaoFel(numero: number, titulo = "", cfg: ConfigPublica = config()): { url: string; nome: string } {
  // a Gestão FEL grava como título o que vem no endereço: o estudo em destaque vai sempre com o título da
  // configuração, e não com o do EngV10 (aberto pela tela de Estudos, regravava o título antigo)
  // endereço curto: /fel/<slug>; os outros estudos vão em /fel/<FAST>, com o título para o primeiro registro
  const destaque = estudoDestaque(cfg)
  if (destaque && numero === destaque.numero) return { url: `/fel/${encodeURIComponent(destaque.slug)}`, nome: `gestao-fel-${numero}` }
  return { url: `/fel/${numero}${titulo ? `?${new URLSearchParams({ titulo })}` : ""}`, nome: `gestao-fel-${numero}` }
}

export function abrirGestaoFel(numero: number, titulo = "") {
  const j = janelaGestaoFel(numero, titulo)
  window.open(j.url, j.nome)
}
