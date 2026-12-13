// O servidor guarda um registro por vez que o PC se apresentou: a tela mostra só o mais recente de cada um.
export function umPorPc<P extends { pc: string; visto: string }>(lista: P[]): P[] {
  const porPc = new Map<string, P>()
  for (const p of lista) {
    const atual = porPc.get(p.pc)
    if (!atual || Date.parse(p.visto) > Date.parse(atual.visto)) porPc.set(p.pc, p)
  }
  return [...porPc.values()].sort((a, b) => a.pc.localeCompare(b.pc))
}
