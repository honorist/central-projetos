// Importado antes de tudo em server.mjs. O Node usa 4 threads para toda leitura de disco; quando o
// OneDrive segura 4 arquivos, nenhuma outra rota consegue ler nada (em 23/10/2026 todas as
// requisições presas terminaram no mesmo instante). Com 16, uma pasta presa não para a Central.
// Vale só se definido antes da primeira operação de disco, por isso este módulo é o primeiro import.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = "16"
