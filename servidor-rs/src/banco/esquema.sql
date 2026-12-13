-- Esquema do banco da Central. Cada documento fica como JSON (texto) na coluna doc.

-- registros editáveis de cada coleção; atualizado_em é o atualizadoEm do doc (decide o conflito)
CREATE TABLE IF NOT EXISTS registros (
  colecao TEXT NOT NULL,
  id TEXT NOT NULL,
  doc TEXT NOT NULL,
  atualizado_em TEXT,
  PRIMARY KEY (colecao, id)
);

-- cópias anteriores (o _versoes do Node); versao = atualizadoEm da cópia com ':' e '.' trocados por '-';
-- feita_em = quando a cópia foi gravada (o mtime do arquivo no Node; a regra por horário da gestaofel usa)
CREATE TABLE IF NOT EXISTS versoes (
  colecao TEXT NOT NULL,
  id TEXT NOT NULL,
  versao TEXT NOT NULL,
  doc TEXT NOT NULL,
  tamanho INTEGER NOT NULL,
  feita_em TEXT NOT NULL,
  PRIMARY KEY (colecao, id, versao)
);

-- removidos (o _lixeira do Node); arquivo = <id>.<ISO com hífens>.json
CREATE TABLE IF NOT EXISTS lixeira (
  colecao TEXT NOT NULL,
  arquivo TEXT NOT NULL,
  id TEXT NOT NULL,
  doc TEXT NOT NULL,
  removido_em TEXT NOT NULL,
  PRIMARY KEY (colecao, arquivo)
);
CREATE INDEX IF NOT EXISTS lixeira_por_id ON lixeira (colecao, id);

-- contador por coleção (o /api/versoes): sobe na mesma transação de toda gravação, remoção e restauração; a tela
-- recarrega a coleção quando o número muda. Coleção sem linha conta como 0.
CREATE TABLE IF NOT EXISTS versoes_colecao (
  colecao TEXT PRIMARY KEY,
  versao INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY,
  doc TEXT NOT NULL
);
