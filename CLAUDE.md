# Central de Projetos: regras para qualquer sessão

1. Toda mudança em src/, server/, scripts/ ou status-app/ sobe a versão no package.json e ganha nota em
   versoes.json, na mesma entrega. Recurso novo sobe o número do meio; correção sobe o último.
2. A nota é para quem usa: o que mudou na tela, de 1 a 6 itens, sem nome de arquivo e sem travessão.
3. Antes de dizer que terminou: npm test, npm run lint, npm run build. O build e o commit recusam versão sem nota.
4. "Novidades" é o sino de mudança de dados. As notas de versão ficam em "O que mudou", no menu do usuário.
5. A identidade visual fica como está (cores, fontes e animações de src/index.css). Reorganizar e padronizar
   com os componentes que já existem; não propor paleta, tipografia nem "cara" nova.
6. Nomes na tela: Pendência (o que precisa de ação; parado, atrasado e vencido são o motivo), GreenDocs,
   Rainbow, Análise de riscos (APP). Financeiro: Realizado, Compromissado, Saldo, Orçamento.
7. Reformulação em andamento: docs/superpowers/specs/2026-12-04-reformulacao-central-design.md.
8. Várias sessões ao mesmo tempo: ninguém edita na pasta principal (a do OneDrive, de onde roda o servidor do
   PC; ela fica só com o main publicado). Cada sessão abre a sua frente e trabalha só na pasta que ela mostra:
   `node scripts/frente.mjs nova <tema>`. A nota vai em NOTA-FRENTE.json (tipo "recurso" ou "correcao",
   titulo, itens), não em versoes.json: a versão é dada no publicar. Antes de começar e de publicar,
   `node scripts/frente.mjs lista` mostra o que cada frente mexe e avisa arquivo mexido por duas.
   Para subir: `node scripts/frente.mjs publicar <tema>` (uma de cada vez: junta no main, dá a versão, roda
   lint, build e testes, faz push, railway up e reinicia a Central do PC).
