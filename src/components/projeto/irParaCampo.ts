/** Leva até um campo das Propriedades (ex.: "PEP") e põe o cursor nele: a ação das telas vazias. */
export function irParaCampo(rotulo: string) {
  // o formulário fica fechado ("Editar dados"): abre e foca o campo quando ele aparecer
  if (!document.querySelector(`[data-prop="${rotulo}"]`)) {
    window.dispatchEvent(new Event("central:editar-dados"))
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (document.querySelector(`[data-prop="${rotulo}"]`)) irParaCampo(rotulo)
    }))
    return
  }
  const grupo = document.querySelector<HTMLElement>(`[data-prop="${rotulo}"]`)
  if (!grupo) return
  grupo.scrollIntoView({ block: "center", behavior: "smooth" })
  grupo.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true })
}
