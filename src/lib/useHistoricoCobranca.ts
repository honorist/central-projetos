// Histórico de cobranças pronto para as telas (29/11/2026): registro da coleção `cobrancas`,
// Itens Enviados do snapshot do Outlook e cadastro de pessoas (liga e-mail a nome).
// As ligações enviado -> registro são calculadas uma vez (um para um) e o envio achado é gravado
// no registro (enviadaEm), para não se perder quando sai da janela de 90 dias dos Enviados.

import { useEffect, useMemo } from "react"
import { useShallow } from "zustand/react/shallow"
import { useCentral } from "@/store/useCentral"
import { anteriorDosItens, historicoDoItem, historicoDosItens, ligarEnviados } from "./cobrados"

const gravando = new Set<string>() // registros com enviadaEm sendo gravado (várias telas usam o hook ao mesmo tempo)

export function useHistoricoCobranca() {
  const { cobrancas, enviados, pessoas, salvar } = useCentral(useShallow(s => ({ cobrancas: s.cobrancas, enviados: s.snaps.outlook?.enviados, pessoas: s.pessoas, salvar: s.salvar })))
  const env = useMemo(() => enviados ?? [], [enviados])
  const ligacoes = useMemo(() => ligarEnviados(cobrancas, env, pessoas), [cobrancas, env, pessoas])

  useEffect(() => {
    for (const c of cobrancas) {
      const em = ligacoes.get(c.id)
      if (em && !c.enviadaEm && !gravando.has(c.id)) {
        gravando.add(c.id)
        void salvar("cobrancas", { ...c, enviadaEm: em }).finally(() => gravando.delete(c.id))
      }
    }
  }, [cobrancas, ligacoes, salvar])

  return {
    historico: (chave: string) => historicoDoItem(chave, cobrancas, env, pessoas, ligacoes),
    anterior: (chaves: string[]) => anteriorDosItens(chaves, cobrancas, env, pessoas, ligacoes),
    historicoDeVarios: (chaves: string[]) => historicoDosItens(chaves, cobrancas, env, pessoas, ligacoes),
  }
}
