// Ajudante do Outlook da nuvem (servidor-rs/src/ponte/mod.rs, `snapshot_do_bruto`): recebe { bruto, hoje } com as
// respostas do conector que a tarefa na nuvem entregou e devolve o snapshot do Outlook pronto para gravar. Os campos
// do conector viram os do coletor e a seleção é a do coletor do PC (scripts/outlook-nuvem.mjs, com a configuração
// do servidor); o formato final é o do gravar-snapshot.mjs (`normalizar`), o mesmo que o PC entrega.

import { atender } from "./comum.mjs"

await atender(async p => {
  const { montarSnapshotNuvem } = await import("../../scripts/outlook-nuvem.mjs")
  const { normalizar } = await import("../../scripts/gravar-snapshot.mjs")
  return normalizar("outlook", montarSnapshotNuvem(p?.bruto), null, p?.hoje)
})
