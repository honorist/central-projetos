# Central de Projetos

App local, no navegador, para acompanhar uma carteira de projetos de engenharia num lugar só:
projetos (tabela, quadro, galeria e linha do tempo), tarefas, notas e atas, e o que vem dos sistemas
da empresa (saldo e requisições do SAP, solicitações do Zeev, documentos do GreenDocs, terceiros,
portal dos alocados da contratada, demandas do fornecedor de automação e o Outlook). Tem também o
report mensal, a ata de passagem para a implantação, a APP (análise de problemas potenciais) e a
apresentação dos estudos FEL.

Servidor Node (`server/`), tela em React + Vite (`src/`), coletores em `scripts/` e um app à parte,
o Status Engenharia (`status-app/`).

## Configuração

Os nomes reais (empresa, contratada, fornecedores, pessoas), os endereços dos sistemas e as pastas
dos MCPs não ficam no código: o servidor e os coletores leem tudo de `config/central.json`.

1. Copie `config/central.exemplo.json` para `config/central.json`.
2. Troque os valores inventados pelos reais (o campo `_leiame` do exemplo explica cada um).
3. Ponha os arquivos da marca (logos, arte do report, fotos da apresentação e os modelos xlsx) em
   `config/marca/`, com os nomes de `marca.arquivos`.

Sem `config/central.json` o servidor não sobe e mostra a mensagem
"Falta config/central.json: copie de config/central.exemplo.json". Arquivo da marca faltando só faz
falhar a ação que o usa (o logo some da tela, o report ou a planilha avisam o que falta).

`config/central.json` e `config/marca/` ficam fora do repositório (veja o `.gitignore`).

## Abrir

Precisa do Node.js. No Windows, dois cliques em `Abrir Central.bat`: na primeira vez ele instala as
dependências, depois sobe o servidor local e abre http://127.0.0.1:4310. `Parar Central.bat` fecha.

Pela linha de comando:

```
npm install
npm run build
npm start          # servidor em http://127.0.0.1:4310
npm run dev        # servidor e Vite juntos, para desenvolver
```

## Railway

O servidor também roda num contêiner Linux (Railway, cobrado por memória). O Railway roda
`npm ci`, `npm run build` e `npm start` (Node 24, campo `engines` do `package.json`). O build do
front não precisa da configuração real.

Variáveis do serviço (só os nomes; os valores ficam no painel do Railway, nunca no repositório):

- `CENTRAL_HOST=0.0.0.0` (escutar na rede do contêiner; no PC fica 127.0.0.1) e
  `CENTRAL_HOSTS=<domínio público>` (aceito no Host e no Origin; separe vários por vírgula).
  `PORT` vem do próprio Railway. Criar o master e o token interno continuam só do próprio PC.
- `CENTRAL_DADOS` e `CENTRAL_CONFIG` apontando para o volume montado (a pasta de dados e o
  `central.json`); `CENTRAL_LOCAL` também no volume, para o segredo da sessão sobreviver ao deploy.
- `CENTRAL_COLETA_SERIAL=1`: um coletor por vez nas rodadas.
- `CENTRAL_DIST_MEMORIA=0`: só o `index.html` em memória; o resto do front sai do disco.
- `NODE_OPTIONS=--max-old-space-size=256 --max-semi-space-size=4`.
- Credenciais (fora do Windows não há o cofre do Windows: vêm destas variáveis e a tela de
  Integrações mostra "definido pelo servidor", só leitura): `GROQ_API_KEY` (e `GROQ_MODEL`,
  opcional), `GD_EMAIL` e `GD_PASSWORD`, `ZEEV_USER` e `ZEEV_PASS`, `DEMANDAS_USER` e
  `DEMANDAS_PASS`, `ENGV10_EMAIL` e `ENGV10_PASSWORD`, `RAINBOW_USER` e `RAINBOW_PASS`.

SAP, Outlook (coleta e atualização automática), Meridian e os passos que gravam nas pastas do
OneDrive ficam no PC: fora do Windows eles não rodam (uma linha no log da subida diz isso) e as
rodadas "tudo" e "web" seguem sem eles.

## Dados

Tudo o que a Central grava fica em `dados/`, um arquivo JSON por registro (projetos, tarefas, notas,
snapshots das coletas, lixeira e versões). A pasta é local, fica fora do repositório e não vai junto
com o código. Sem banco SQLite de propósito: a pasta pode ser sincronizada entre dois PCs e cada
gravação é atômica (grava `.tmp` e renomeia).

## Testes e conferência

```
npx tsc -b
npx eslint .
npx vitest run
node scripts/varredura.mjs
```

Os testes usam `config/central.exemplo.json` (valores inventados), nunca a configuração real. Os que
precisam de algo que só existe no PC de quem usa (modelos xlsx da marca, MCPs, navegador do Playwright)
são pulados quando isso não está presente.

`scripts/varredura.mjs` procura, em tudo que vai para o repositório, os nomes e números reais (os da
configuração e os de `dados/`). Tem que terminar sem achados antes de cada publicação.
