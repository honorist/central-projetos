// Os testes do front leem os nomes da configuração de exemplo (valores inventados), como a tela leria
// do GET /api/config depois do login.
import { configPublica, lerConfig } from "./server/config.mjs"
import { definirConfigPublica } from "./src/lib/configPublica.ts"

definirConfigPublica(configPublica(lerConfig()))
