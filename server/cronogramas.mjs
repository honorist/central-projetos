// Cronogramas fora da rede (30/11/2026): a pasta da carteira (.mpp) fica num drive da rede interna da
// empresa e só abre no PC do trabalho. Lá a coleta "cronogramas" guarda a lista de nomes e o resumo dos
// cronogramas ligados; nos outros lugares (PC de casa pelo OneDrive, nuvem pela ponte) vale essa coleta.
// Onde a pasta abre, a leitura é a de agora.

export const AVISO_REDE = "A pasta dos cronogramas fica na rede interna da empresa e não abre neste computador. Abra a Central no PC do trabalho e clique em Atualizar > Cronogramas para trazer a lista e o avanço."

const daColeta = snap => ({ coletadoEm: snap.coletadoEm, pc: snap.pc })

/** Nomes dos .mpp: os da pasta, se abrir; senão os da última coleta (com quando e onde); sem coleta, o aviso. */
export async function listaComReserva({ listar, pasta, snapshot }) {
  try {
    return { pasta, arquivos: listar() }
  } catch {
    const snap = await snapshot().catch(() => null)
    if (!snap?.arquivos) throw new Error(AVISO_REDE)
    return { pasta: snap.pasta ?? pasta, arquivos: snap.arquivos, daColeta: daColeta(snap) }
  }
}

/** Resumo do cronograma ligado: lido agora, se der; senão o da última coleta; sem ele, o aviso. */
export async function resumoComReserva({ ler, arquivo, snapshot }) {
  try {
    return await ler(arquivo)
  } catch (e) {
    const snap = await snapshot().catch(() => null)
    const r = snap?.resumos?.[arquivo]
    if (r) return { ...r, daColeta: daColeta(snap) }
    throw new Error(snap?.erros?.[arquivo] ?? (/ENOENT|não instalado/i.test(e.message) ? AVISO_REDE : e.message))
  }
}
