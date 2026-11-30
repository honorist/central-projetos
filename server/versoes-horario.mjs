// Cópias de segurança do estudo da Gestão FEL (pedido do usuário em 11/11/2026): o app grava sozinho a cada
// poucos segundos, e guardar uma cópia por gravação fazia as 20 guardadas cobrirem só 14 minutos. Agora é uma
// cópia às 11h e outra às 16h (hora do PC), guardadas por 2 meses. A cópia é feita na primeira gravação
// depois de cada marco: é o estudo como estava naquela hora. Funções puras, usadas pelo armazém.

export const HORAS_DA_COPIA = [11, 16]
export const MESES_GUARDADOS = 2

/** O marco (11h ou 16h) mais recente que já passou. */
export function ultimoMarco(agora) {
  const marcos = [-1, 0].flatMap(d => HORAS_DA_COPIA.map(h => new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + d, h, 0, 0, 0)))
  return marcos.filter(m => m <= agora).at(-1)
}

/** ultimaCopia: quando a cópia mais nova foi feita (null se não há nenhuma). Guarda se ela é de antes do último marco. */
export function deveGuardarCopia(ultimaCopia, agora = new Date()) {
  return !ultimaCopia || ultimaCopia < ultimoMarco(agora)
}

/** Cópia feita há mais de 2 meses (do calendário). */
export function copiaVencida(feitaEm, agora = new Date()) {
  const limite = new Date(agora)
  limite.setMonth(limite.getMonth() - MESES_GUARDADOS)
  return feitaEm < limite
}
