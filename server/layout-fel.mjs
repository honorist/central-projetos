// Conta de linhas e alturas dos textos do mês na página do estudo em FEL (report mensal). Tirada de
// dentro do paginaFel (report-mensal.mjs) em 11/11/2026 para a tela do Report da Gestão FEL avisar,
// enquanto o usuário digita, que o texto ficou longo: a tela tem um espelho desta conta
// ([FEL]/src/lib/layoutReportFel.ts) e o teste layout-fel.test.mjs prova que as duas batem.
// Sem importar nada: o espelho precisa ser igual linha a linha.

// slide A3 de 26,65 x 15 pol. (os mesmos números do report-mensal.mjs)
const W = 26.65, H = 15

/** Fonte padrão dos textos do mês (pedido de 10/11/2026: 14 pt, sem reduzir sozinho). */
export const FONTE_PADRAO = 14
/** Menor fonte que o usuário pode escolher: a mesma menor letra que o `caber` do report já usa (10 pt). */
export const FONTE_MINIMA = 10
/** Menor altura das imagens do mês (pol.): abaixo disso elas não encolhem mais e passam do fim do slide. */
export const FOTO_MINIMA = 1.2

/** Fonte dos textos do mês: a escolhida no report (inteira, de 10 a 14 pt) ou a padrão. */
export const fonteTextosFel = v => (Number.isInteger(v) && v >= FONTE_MINIMA && v <= FONTE_PADRAO ? v : FONTE_PADRAO)

// mede o texto sem as marcações de markdown (07/12/2026): a mesma regra do limparMd (markdown-texto.mjs), repetida
// aqui porque este arquivo não importa nada
const semMd = t => String(t).split("\n").map(l => {
  const tit = /^\s*#{1,3}\s+(.*)$/.exec(l), m = /^(\s*)[-*]\s+(.*)$/.exec(l)
  return (tit ? tit[1] : m ? `${m[1]}• ${m[2]}` : l).replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1").replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "$1")
}).join("\n")
// o PowerPoint some com os espaços do começo da linha: viram espaços fixos para o subitem manter o recuo digitado
const recuo = t => t.replace(/^[ \t]+/, m => " ".repeat(m.replace(/\t/g, "    ").length))
// como foram escritos (sem marcador, espaços e linhas em branco mantidos)
const comoEscrito = (itens, vazio) => (itens?.some(t => t.trim()) ? itens.map(recuo).join("\n") : vazio)

/**
 * Textos do mês e onde cada quadro fica na coluna da esquerda (polegadas). `it` é o item "fel" do report
 * (destaque, entregas, proximos, riscos, apoio, fotos, fonte). `temLegenda`: alguma imagem tem legenda.
 * `sobra` é a altura que resta para as imagens; `cabe` = as imagens ficam dentro do slide.
 */
export function layoutTextosFel(it, temLegenda = (it.fotos ?? []).some(f => f.legenda?.trim())) {
  const fonte = fonteTextosFel(it.fonte)
  const wl = (W - 1.2) * 0.58 - 0.4, wm = (wl - 0.6) / 2
  const alturaTxt = (texto, w, hMin) => {
    const porLinha = Math.max(1, Math.floor((w * 72) / (fonte * 0.47)))
    const n = semMd(texto).split("\n").reduce((t, l) => t + Math.max(1, Math.ceil(l.length / porLinha)), 0)
    return Math.max(hMin, (n * fonte * 1.2) / 72 + 0.1)
  }
  let y = 2.15 + 1.45 + 0.35
  // destaque do mês (quando escrito)
  const yDestaque = y
  if (it.destaque?.trim()) y += 1.25

  const tEnt = comoEscrito(it.entregas, "Sem entregas no mês"), tProx = comoEscrito(it.proximos, "A definir")
  const yEP = y, hEP = Math.max(alturaTxt(tEnt, wm, 1.2), alturaTxt(tProx, wm, 1.2))
  y += 0.55 + hEP + 0.25

  // riscos e, ao lado, o que precisamos da liderança
  const temApoio = it.apoio?.length > 0
  const wRisco = temApoio ? wm : wl
  const riscos = String(it.riscos ?? "").replace(/\r/g, "").split("\n").map(t => t.replace(/\s+$/, ""))
  while (riscos.length && !riscos[0].trim()) riscos.shift()
  while (riscos.length && !riscos[riscos.length - 1].trim()) riscos.pop()
  const tRisco = comoEscrito(riscos, "Sem pontos de atenção no mês."), tApoio = temApoio ? comoEscrito(it.apoio, "") : ""
  const yRA = y, hRA = Math.max(alturaTxt(tRisco, wRisco, 0.6), temApoio ? alturaTxt(tApoio, wm, 0.6) : 0)
  y += 0.55 + hRA + 0.25

  // imagens: descem até perto do rodapé; com legenda a foto encolhe para caber
  const hLeg = temLegenda ? 0.36 : 0
  const yImagens = y, yFotos = y + 0.5, sobra = H - 0.2 - yFotos - hLeg
  return {
    fonte, wl, wm, yDestaque, tEnt, tProx, yEP, hEP, temApoio, wRisco, tRisco, tApoio, yRA, hRA,
    yImagens, yFotos, hLeg, sobra, hFotos: Math.max(FOTO_MINIMA, sobra), cabe: sobra >= FOTO_MINIMA,
    // quantas linhas de texto (na fonte atual) passam do que cabe; 0 quando cabe
    linhasAMais: sobra >= FOTO_MINIMA ? 0 : Math.ceil((FOTO_MINIMA - sobra) / ((fonte * 1.2) / 72) - 1e-9),
  }
}
