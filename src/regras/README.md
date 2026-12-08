# Regras compartilhadas

Aqui entram regras puras (sem efeito colateral) usadas pela tela e pelo servidor, importadas direto pelo Node 24 sem build.
Proibido: alias `@/`; imports relativos devem terminar em `.ts`; tipos entram com `import type`.
Proibido: `enum`, `namespace` e propriedades de parâmetro em construtores (o Node só remove tipos).
Proibido importar React, módulos `node:` ou `src/lib`.
As guardas ficam em `regras.test.ts` (imports) e `server/regras-subida.test.mjs` (subida no Node).
