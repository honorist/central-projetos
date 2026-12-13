// Ajudante do rascunho do pedido de materiais no Outlook do PC: o mesmo assunto, corpo (corpoDoPedido de
// server/rotas/materiais.mjs) e motor (rascunhoNovo de scripts/outlook-coletar.mjs) que o Node usa. Só cria o
// rascunho e abre a janela; nunca envia.
//   { para, cc, tipo, projeto, itens, arquivo } -> o que o motor devolveu

import { TIPOS } from "../../server/materiais.mjs"
import { corpoDoPedido } from "../../server/rotas/materiais.mjs"
import { rascunhoNovo } from "../../scripts/outlook-coletar.mjs"
import { atender } from "./comum.mjs"

await atender(async ({ para, cc, tipo, projeto, itens, arquivo }) =>
  rascunhoNovo({ para, cc, assunto: `${TIPOS[tipo]} - ${projeto.nome}`, html: corpoDoPedido({ tipo, projeto, itens }), anexos: [arquivo] }))
