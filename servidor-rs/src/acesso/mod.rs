//! Login da Central: usuários, senhas, sessões e o portão de /api, portados de server/acesso.mjs,
//! server/rotas/acesso.mjs, server/permissoes.mjs e do `portao` de server/server.mjs.
//!
//! Para as outras rotas: o middleware [`portao`] já roda antes de todas (ver app.rs); a rota que precisa do
//! usuário recebe o extrator [`Usuario`] (sem usuário ele responde 401 `{erro, login: true}`).

pub mod rotas;
pub mod senha;
pub mod sessao;

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::request::Parts;
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use base64::engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE_NO_PAD};
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use base64::Engine;
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde_json::{json, Map, Value};

use crate::auditoria::Auditoria;
use crate::banco::{iso, Banco};
use crate::erro::{bloqueando, Erro};
use senha::Hash;
use sessao::{Payload, SESSAO_MS};

pub const COOKIE_SESSAO: &str = "central_sessao";
const SENHA_MIN: usize = 8;
const MAX_ERROS: u32 = 5;
const ESPERA_MS: i64 = 15 * 60 * 1000;
const SEGREDO_MIN: usize = 20;
pub const MSG_LOGIN: &str = "E-mail ou senha não conferem";
pub const MSG_SEM_LOGIN: &str = "Entre com seu usuário";
pub const SO_LEITURA: &str = "Seu usuário é só de leitura";
/// Falha ao ler os usuários: 500 com o texto do Node (o detalhe do banco não sai na resposta).
pub const MSG_LEITURA: &str = "Não deu para ler os usuários";

fn leitura(e: crate::banco::ErroBanco) -> Erro {
    // o detalhe fica só na saída de erro do servidor, como o log do Node
    eprintln!("acesso: usuários ilegíveis: {e}"); // texto
    Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, MSG_LEITURA)
}

/// Telas do menu (ids de src/App.tsx), na ordem do menu: o que o master pode liberar para cada usuário.
pub const ABAS_CENTRAL: [&str; 14] = [
    "hoje",
    "projetos",
    "estudos",
    "documentos",
    "status",
    "zeev",
    "financeiro",
    "terceiros",
    "demandas",
    "alocados",
    "orientacoes",
    "tarefas",
    "reunioes",
    "integracoes",
];
/// Papéis que a tela Usuários cria (o master só nasce pelo criar-master).
const PAPEIS_CRIAVEIS: [&str; 2] = ["editor", "leitor"];
/// Rotas de /api/acesso que respondem sem sessão.
const ROTAS_PUBLICAS: [&str; 4] = ["estado", "entrar", "criar-master", "sair"];
/// Rotas da ponte que respondem pela chave (a rota confere): a sessão nunca vale nelas.
pub(crate) const ROTAS_PONTE_CHAVE: [&str; 4] = ["pedido", "snapshot", "progresso", "cloudflare"];
/// Páginas fora da API que também pedem sessão.
const PAGINAS_PROTEGIDAS: [&str; 4] = ["organograma", "fel", "fel-anexos", "marca"];
/// O que o leitor pode gravar: só a própria conta.
const ESCRITAS_DO_LEITOR: [&str; 3] = [
    "/api/acesso/minha-senha",
    "/api/acesso/sair",
    "/api/acesso/sair-de-todos",
];

// ------------------------------------------------------------------------------------------- utilitários

/// Comparação em tempo constante (o `crypto.timingSafeEqual` com a checagem de tamanho antes).
pub(crate) fn iguais_em_tempo_constante(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let dif = a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y));
    std::hint::black_box(dif) == 0
}

const TOLERANTE: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::Indifferent)
        .with_decode_allow_trailing_bits(true),
);

/// Base64 lido como o `Buffer.from(texto, "base64" | "base64url")` do Node: aceita os dois alfabetos, para no
/// primeiro `=`, ignora o que não é base64 e descarta o resto que não forma byte.
pub(crate) fn base64_tolerante(texto: &str) -> Vec<u8> {
    let mut limpo: String = texto
        .chars()
        .take_while(|c| *c != '=')
        .filter_map(|c| match c {
            '-' => Some('+'),
            '_' => Some('/'),
            c if c.is_ascii_alphanumeric() || c == '+' || c == '/' => Some(c),
            _ => None,
        })
        .collect();
    if limpo.len() % 4 == 1 {
        limpo.pop();
    }
    TOLERANTE
        .decode(&limpo)
        .or_else(|_| STANDARD_NO_PAD.decode(&limpo))
        .unwrap_or_default()
}

/// `String(v)` do JavaScript para um valor JSON.
pub(crate) fn string_js(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(), // texto
        Value::Number(n) => crate::json_js::numero(n),
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|x| {
                if x.is_null() {
                    String::new()
                } else {
                    string_js(x)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `String(v ?? "")`: ausente ou null vira texto vazio.
pub(crate) fn texto_ou_vazio(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(x) => string_js(x),
    }
}

/// Verdade do JavaScript (`!!v`).
pub(crate) fn verdadeiro(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn normalizar_email(v: Option<&Value>) -> String {
    texto_ou_vazio(v).trim().to_lowercase()
}

/// `senha.length` do JavaScript conta unidades UTF-16.
fn exigir_senha(v: Option<&Value>) -> Result<String, Erro> {
    match v {
        Some(Value::String(s)) if s.encode_utf16().count() >= SENHA_MIN => Ok(s.clone()),
        _ => Err(Erro::novo(
            StatusCode::BAD_REQUEST,
            format!("A senha precisa ter pelo menos {SENHA_MIN} caracteres"), // texto
        )),
    }
}

fn exigir_papel(v: Option<&Value>) -> Result<&'static str, Erro> {
    let papel = v.and_then(Value::as_str).unwrap_or("");
    PAPEIS_CRIAVEIS
        .into_iter()
        .find(|p| *p == papel)
        .ok_or_else(|| Erro::novo(StatusCode::BAD_REQUEST, "Papel inválido"))
}

/// Telas liberadas: sem repetição e na ordem do menu; ausente ou null = todas (None).
fn normalizar_abas(v: Option<&Value>) -> Result<Option<Vec<&'static str>>, Erro> {
    let lista = match v {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Array(a)) => a,
        Some(_) => return Err(Erro::novo(StatusCode::BAD_REQUEST, "Telas inválidas")),
    };
    let conhecida = |x: &Value| x.as_str().is_some_and(|s| ABAS_CENTRAL.contains(&s));
    if let Some(fora) = lista.iter().find(|x| !conhecida(x)) {
        return Err(Erro::novo(
            StatusCode::BAD_REQUEST,
            format!("Tela desconhecida: {}", string_js(fora)), // texto
        ));
    }
    if lista.is_empty() {
        return Err(Erro::novo(
            StatusCode::BAD_REQUEST,
            "Escolha pelo menos uma tela",
        ));
    }
    Ok(Some(
        ABAS_CENTRAL
            .into_iter()
            .filter(|a| lista.iter().any(|x| x.as_str() == Some(*a)))
            .collect(),
    ))
}

/// O usuário sem sal, hash, versão da sessão e data da senha, com `podeComprarZeev` calculado.
pub fn publico(u: &Value) -> Value {
    let mut m = u.as_object().cloned().unwrap_or_default();
    for k in ["sal", "hash", "sessaoVersao", "senhaDesde"] {
        m.shift_remove(k);
    }
    let pode = u.get("papel").and_then(Value::as_str) == Some("master")
        || u.get("podeComprarZeev") == Some(&Value::Bool(true));
    m.insert("podeComprarZeev".into(), Value::Bool(pode));
    Value::Object(m)
}

/// `u.sessaoVersao += 1` do Node (sem número vira NaN, que o JSON grava como null).
fn incrementar(v: Option<&Value>) -> Value {
    match v {
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => Value::from(i + 1),
            None => n
                .as_f64()
                .and_then(|f| serde_json::Number::from_f64(f + 1.0))
                .map_or(Value::Null, Value::Number),
        },
        _ => Value::Null,
    }
}

fn email_de(u: &Value) -> Option<&str> {
    u.get("email").and_then(Value::as_str)
}

fn nao_encontrado() -> Erro {
    Erro::novo(StatusCode::NOT_FOUND, "Usuário não encontrado")
}

// ------------------------------------------------------------------------------------------- segredos

/// Segredo da sessão e token interno em `pasta` (CENTRAL_LOCAL), como `segredosLocais` do Node: lê cada
/// arquivo; ausente, vazio ou com menos de 20 caracteres, gera de novo (32 bytes em base64url) e grava por
/// tmp e rename.
pub fn segredos_locais(pasta: &Path) -> Result<(String, String), String> {
    std::fs::create_dir_all(pasta)
        .map_err(|e| format!("não criou a pasta local {}: {e}", pasta.display()))?; // texto
    let ler = |nome: &str| -> Result<String, String> {
        let arq = pasta.join(nome);
        let lido = || {
            std::fs::read_to_string(&arq)
                .map(|s| trim_js(&s).to_string()) // texto
                .unwrap_or_default()
        };
        let atual = lido();
        if atual.encode_utf16().count() >= SEGREDO_MIN {
            return Ok(atual);
        }
        let mut b = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut b);
        let novo = URL_SAFE_NO_PAD.encode(b);
        let tmp = pasta.join(format!("{nome}.{}.tmp", std::process::id())); // texto
        let gravado = std::fs::write(&tmp, &novo).and_then(|_| renomear(&tmp, &arq));
        if let Err(e) = gravado {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("Não deu para gravar o segredo {nome}: {e}")); // texto
        }
        let conferido = lido();
        if conferido.encode_utf16().count() < SEGREDO_MIN {
            return Err(format!("Não deu para gravar o segredo {nome}")); // texto
        }
        Ok(conferido)
    };
    Ok((ler("segredo-sessao")?, ler("token-interno")?))
}

/// `String.prototype.trim` do JS: além dos espaços, tira o U+FEFF (BOM de arquivo salvo por editor do
/// Windows), que o `str::trim` do Rust não tira.
fn trim_js(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// rename pode falhar por instantes no Windows (antivírus, OneDrive): tenta de novo, como o Node.
fn renomear(de: &Path, para: &Path) -> std::io::Result<()> {
    let mut i = 1;
    loop {
        match std::fs::rename(de, para) {
            Ok(()) => return Ok(()),
            Err(e) if i < 5 && e.kind() == std::io::ErrorKind::PermissionDenied => {
                std::thread::sleep(std::time::Duration::from_millis(100));
                i += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

// ------------------------------------------------------------------------------------------- núcleo

/// Tentativas erradas de um e-mail; `desde` é quando o bloqueio começou.
#[derive(Clone, Copy)]
struct Tentativas {
    n: u32,
    ate: i64,
    desde: i64,
}

/// Núcleo do acesso (o `criarAcesso` do Node) sobre a tabela `usuarios`. Os métodos bloqueiam (SQLite e
/// scrypt): chame dentro de [`bloqueando`].
#[derive(Clone)]
pub struct Acesso {
    banco: Banco,
    segredo: Arc<str>,
    token_interno: Arc<str>,
    /// Bloqueio por tentativas, só em memória, como no Node.
    erros: Arc<Mutex<HashMap<String, Tentativas>>>,
    /// Hash de mentira para o e-mail inexistente gastar o mesmo tempo.
    falso: Arc<Hash>,
}

impl Acesso {
    pub fn novo(banco: Banco, segredo: String, token_interno: String) -> Acesso {
        Acesso {
            banco,
            segredo: segredo.into(),
            token_interno: token_interno.into(),
            erros: Arc::default(),
            falso: Arc::new(senha::hash("senha-falsa-para-igualar-o-tempo")),
        }
    }

    fn agora(&self) -> DateTime<Utc> {
        self.banco.relogio().agora()
    }

    fn token(&self, u: &Value, continuar: bool, agora_ms: i64) -> String {
        let p = Payload {
            u: u.get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(), // texto
            // sem versão no documento o token nunca vale (no Node o `v` sumiria do JSON e daria no mesmo)
            v: u.get("sessaoVersao")
                .and_then(Value::as_f64)
                .map_or(-1, |f| f as i64),
            exp: agora_ms + SESSAO_MS,
            c: Some(continuar),
        };
        sessao::assinar(&p, &self.segredo)
    }

    fn novo_usuario(
        &self,
        corpo: &Map<String, Value>,
        papel: &str,
        trocar_senha: bool,
    ) -> Result<Value, Erro> {
        let e = normalizar_email(corpo.get("email"));
        if e.is_empty() {
            return Err(Erro::novo(StatusCode::BAD_REQUEST, "Informe o e-mail"));
        }
        let senha = exigir_senha(corpo.get("senha"))?;
        let nome = texto_ou_vazio(corpo.get("nome")).trim().to_string(); // texto
        let agora = iso(self.agora());
        let h = senha::hash(&senha);
        Ok(json!({
            "id": uuid::Uuid::new_v4().to_string(), // texto
            "email": e,
            "nome": if nome.is_empty() { e.clone() } else { nome },
            "papel": papel,
            "ativo": true,
            "trocarSenha": trocar_senha,
            "criadoEm": agora,
            "sal": h.sal,
            "hash": h.hash,
            "senhaDesde": agora,
            "sessaoVersao": 0,
        }))
    }

    /// O primeiro master (a rota só deixa do próprio PC).
    pub fn criar_master(&self, corpo: &Map<String, Value>) -> Result<Value, Erro> {
        let ja_tem = |l: &[Value]| -> Result<(), Erro> {
            if l.iter()
                .any(|u| u.get("papel").and_then(Value::as_str) == Some("master"))
            {
                return Err(Erro::novo(StatusCode::FORBIDDEN, "Já existe um master"));
            }
            let e = normalizar_email(corpo.get("email"));
            if l.iter().any(|u| email_de(u) == Some(e.as_str())) {
                return Err(Erro::novo(
                    StatusCode::CONFLICT,
                    "Já existe um usuário com esse e-mail",
                ));
            }
            Ok(())
        };
        ja_tem(&self.banco.usuarios().map_err(leitura)?)?;
        let u = self.novo_usuario(corpo, "master", false)?;
        self.banco.alterar_usuarios(|l| {
            ja_tem(l)?;
            l.push(u.clone());
            Ok::<_, Erro>(())
        })?;
        Ok(publico(&u))
    }

    /// Login: confere a senha, aplica o bloqueio de 5 erros por 15 min e grava o `ultimoAcesso`.
    /// Devolve o usuário público e o token da sessão.
    pub fn entrar(
        &self,
        email: Option<&Value>,
        senha_dada: Option<&Value>,
        continuar: bool,
    ) -> Result<(Value, String), Erro> {
        let e = normalizar_email(email);
        let agora = self.agora();
        let t = agora.timestamp_millis();
        // um login por vez, como no Node (lá o entrar inteiro é síncrono)
        let mut erros = self.erros.lock().unwrap_or_else(|p| p.into_inner());
        let mut reg = erros.get(&e).copied();
        if let Some(r) = reg.filter(|r| r.ate > t) {
            // a senha foi redefinida depois do bloqueio: libera
            let desde = self
                .banco
                .usuarios()?
                .iter()
                .find(|x| email_de(x) == Some(e.as_str()))
                .and_then(|x| x.get("senhaDesde")?.as_str().map(str::to_string))
                .and_then(|s| DateTime::parse_from_rfc3339(&s).ok())
                .map(|d| d.timestamp_millis());
            if desde.is_some_and(|d| d > r.desde) {
                erros.remove(&e);
                reg = None;
            } else {
                let min = ((r.ate - t) as f64 / 60000.0).ceil() as i64;
                return Err(Erro::novo(
                    StatusCode::TOO_MANY_REQUESTS,
                    format!("Muitas tentativas. Tente de novo em {min} min"), // texto
                ));
            }
        }
        let usuarios = self.banco.usuarios().map_err(leitura)?;
        let u = usuarios.iter().find(|x| email_de(x) == Some(e.as_str()));
        let senha = texto_ou_vazio(senha_dada);
        let confere = match u {
            Some(u) => Hash::do_doc(u).is_some_and(|h| senha::conferir(&senha, &h)),
            None => senha::conferir(&senha, &self.falso),
        };
        let u = match u {
            Some(u) if confere && verdadeiro(u.get("ativo")) => u,
            _ => {
                let base = match reg {
                    Some(r) if r.ate <= t && r.n >= MAX_ERROS => 0,
                    Some(r) => r.n,
                    None => 0,
                };
                let n = base + 1;
                let novo = if n >= MAX_ERROS {
                    Tentativas {
                        n,
                        ate: t + ESPERA_MS,
                        desde: t,
                    }
                } else {
                    Tentativas {
                        n,
                        ate: 0,
                        desde: 0,
                    }
                };
                erros.insert(e, novo);
                return Err(Erro::novo(StatusCode::UNAUTHORIZED, MSG_LOGIN));
            }
        };
        erros.remove(&e);
        let id = u.get("id").cloned().unwrap_or(Value::Null);
        let quando = iso(agora);
        let u = self.banco.alterar_usuarios(|l| {
            let u = l
                .iter_mut()
                .find(|x| x.get("id") == Some(&id))
                .ok_or_else(nao_encontrado)?;
            u["ultimoAcesso"] = Value::String(quando);
            Ok::<_, Erro>(u.clone())
        })?;
        Ok((publico(&u), self.token(&u, continuar, t)))
    }

    /// O usuário público da sessão do cookie, se o token vale, o usuário existe, está ativo e a versão bate.
    pub fn usuario_da_sessao(&self, token: &str) -> Result<Option<Value>, Erro> {
        let Some(p) = sessao::ler(token, &self.segredo, self.agora().timestamp_millis()) else {
            return Ok(None);
        };
        let Some(u) = self.banco.usuario(&p.u).map_err(leitura)? else {
            return Ok(None);
        };
        let versao_bate = u.get("sessaoVersao").and_then(Value::as_f64) == Some(p.v as f64);
        if !verdadeiro(u.get("ativo")) || !versao_bate {
            return Ok(None);
        }
        Ok(Some(publico(&u)))
    }

    /// A sessão foi aberta com "continuar conectado"?
    pub fn continuar_da_sessao(&self, token: Option<&str>) -> bool {
        token
            .and_then(|t| sessao::ler(t, &self.segredo, self.agora().timestamp_millis()))
            .and_then(|p| p.c)
            == Some(true)
    }

    /// Já existe um master?
    pub fn tem_master(&self) -> Result<bool, Erro> {
        Ok(self
            .banco
            .usuarios()
            .map_err(leitura)?
            .iter()
            .any(|u| u.get("papel").and_then(Value::as_str) == Some("master")))
    }

    pub fn listar(&self) -> Result<Vec<Value>, Erro> {
        Ok(self
            .banco
            .usuarios()
            .map_err(leitura)?
            .iter()
            .map(publico)
            .collect())
    }

    /// Usuário novo pela tela Usuários: nasce com a senha a trocar.
    pub fn criar_usuario(&self, corpo: &Map<String, Value>) -> Result<Value, Erro> {
        let papel = match corpo.get("papel") {
            None => "editor",
            p => exigir_papel(p)?,
        };
        let abas = normalizar_abas(corpo.get("abas"))?;
        let e = normalizar_email(corpo.get("email"));
        let repetido = |l: &[Value]| -> Result<(), Erro> {
            if l.iter().any(|u| email_de(u) == Some(e.as_str())) {
                return Err(Erro::novo(
                    StatusCode::CONFLICT,
                    "Já existe um usuário com esse e-mail",
                ));
            }
            Ok(())
        };
        repetido(&self.banco.usuarios().map_err(leitura)?)?;
        let mut u = self.novo_usuario(corpo, papel, true)?;
        if let Some(abas) = abas {
            u["abas"] = json!(abas);
        }
        u["podeComprarZeev"] =
            Value::Bool(corpo.get("podeComprarZeev") == Some(&Value::Bool(true)));
        self.banco.alterar_usuarios(|l| {
            repetido(l)?;
            l.push(u.clone());
            Ok::<_, Erro>(())
        })?;
        Ok(publico(&u))
    }

    /// Troca da própria senha: confere a atual, grava a nova, derruba as outras sessões e devolve o token novo.
    pub fn trocar_minha_senha(
        &self,
        id: &str,
        atual: Option<&Value>,
        nova: Option<&Value>,
        continuar: bool,
    ) -> Result<(Value, String), Erro> {
        let u = self
            .banco
            .usuario(id)
            .map_err(leitura)?
            .ok_or_else(nao_encontrado)?;
        let atual = texto_ou_vazio(atual);
        if !Hash::do_doc(&u).is_some_and(|h| senha::conferir(&atual, &h)) {
            return Err(Erro::novo(
                StatusCode::BAD_REQUEST,
                "A senha atual não confere",
            ));
        }
        let nova = exigir_senha(nova)?;
        let h = senha::hash(&nova);
        let agora = self.agora();
        let quando = iso(agora);
        let u = self.banco.alterar_usuarios(|l| {
            let u = l
                .iter_mut()
                .find(|x| x.get("id").and_then(Value::as_str) == Some(id))
                .ok_or_else(nao_encontrado)?;
            u["sal"] = Value::String(h.sal.clone());
            u["hash"] = Value::String(h.hash.clone());
            u["senhaDesde"] = Value::String(quando);
            u["trocarSenha"] = Value::Bool(false);
            u["sessaoVersao"] = incrementar(u.get("sessaoVersao"));
            Ok::<_, Erro>(u.clone())
        })?;
        Ok((
            publico(&u),
            self.token(&u, continuar, agora.timestamp_millis()),
        ))
    }

    /// Sair de todos os aparelhos: sobe a versão da sessão, e o cookie de cada aparelho deixa de valer.
    pub fn sair_de_todos(&self, id: &str) -> Result<(), Erro> {
        self.banco.alterar_usuarios(|l| {
            let u = l
                .iter_mut()
                .find(|x| x.get("id").and_then(Value::as_str) == Some(id))
                .ok_or_else(nao_encontrado)?;
            u["sessaoVersao"] = incrementar(u.get("sessaoVersao"));
            Ok::<_, Erro>(())
        })
    }

    /// Alteração de um usuário pela tela Usuários (o `alterarUsuario` do Node, mesma ordem de checagens).
    /// Papel, desativação e senha nova sobem a versão da sessão: valem para o extrator na hora. Tudo numa
    /// transação só: se uma checagem falha nada é gravado.
    pub fn alterar_usuario(&self, id: &str, corpo: &Map<String, Value>) -> Result<Value, Erro> {
        let invalido = |msg: &str| Erro::novo(StatusCode::BAD_REQUEST, msg.to_string()); // texto
        let (nome, ativo, senha_nova, papel) = (
            corpo.get("nome"),
            corpo.get("ativo"),
            corpo.get("senhaNova"),
            corpo.get("papel"),
        );
        let (abas, pode_zeev) = (corpo.get("abas"), corpo.get("podeComprarZeev"));
        let quando = iso(self.agora());
        self.banco.alterar_usuarios(|l| {
            let u = l
                .iter_mut()
                .find(|x| x.get("id").and_then(Value::as_str) == Some(id))
                .ok_or_else(nao_encontrado)?;
            let e_master = u.get("papel").and_then(Value::as_str) == Some("master");
            if papel.is_some() {
                if e_master {
                    return Err(invalido("O papel do master não muda"));
                }
                exigir_papel(papel)?;
            }
            let abas_ok = match abas {
                Some(_) => normalizar_abas(abas)?,
                None => None,
            };
            if pode_zeev.is_some_and(|v| !v.is_boolean()) {
                return Err(invalido("Valor inválido para podeComprarZeev"));
            }
            if ativo.is_some_and(|v| !v.is_boolean()) {
                return Err(invalido("Valor inválido para ativo"));
            }
            if ativo == Some(&Value::Bool(false)) && e_master {
                return Err(invalido("O master não pode ser desativado"));
            }
            let hash_novo = match senha_nova {
                Some(v) => Some(senha::hash(&exigir_senha(Some(v))?)),
                None => None,
            };
            if let Some(n) = nome {
                let novo = trim_js(&string_js(n)).to_string(); // texto
                if !novo.is_empty() {
                    u["nome"] = Value::String(novo);
                }
            }
            if let Some(Value::Bool(a)) = ativo {
                if verdadeiro(u.get("ativo")) != *a {
                    u["ativo"] = Value::Bool(*a);
                    if !*a {
                        u["sessaoVersao"] = incrementar(u.get("sessaoVersao"));
                    }
                }
            }
            if let Some(p) = papel.and_then(Value::as_str) {
                if u.get("papel").and_then(Value::as_str) != Some(p) {
                    u["papel"] = Value::String(p.to_string()); // texto
                                                               // o papel novo vale a partir do próximo login
                    u["sessaoVersao"] = incrementar(u.get("sessaoVersao"));
                }
            }
            if abas.is_some() {
                match abas_ok {
                    Some(a) => u["abas"] = json!(a),
                    None => {
                        if let Some(m) = u.as_object_mut() {
                            m.shift_remove("abas");
                        }
                    }
                }
            }
            if let Some(v) = pode_zeev {
                u["podeComprarZeev"] = v.clone();
            }
            if let Some(h) = hash_novo {
                u["sal"] = Value::String(h.sal);
                u["hash"] = Value::String(h.hash);
                u["senhaDesde"] = Value::String(quando);
                u["sessaoVersao"] = incrementar(u.get("sessaoVersao"));
                u["trocarSenha"] = Value::Bool(true);
            }
            Ok::<_, Erro>(publico(u))
        })
    }

    /// Quem está pedindo: `{email: "sistema"}` para o token interno vindo do próprio PC, o usuário da sessão do
    /// cookie, ou ninguém. Erro do banco vira 500 (nunca "sem login").
    pub fn quem_pede(&self, cabecalhos: &HeaderMap, local: bool) -> Result<Option<Usuario>, Erro> {
        if let Some(v) = cabecalhos.get("x-central-interno") {
            let recebido = v.as_bytes();
            if local
                && !recebido.is_empty()
                && iguais_em_tempo_constante(recebido, self.token_interno.as_bytes())
            {
                return Ok(Some(Usuario(json!({ "email": "sistema" }))));
            }
        }
        match ler_cookie_sessao(cabecalhos) {
            Some(tk) => Ok(self.usuario_da_sessao(&tk)?.map(Usuario)),
            None => Ok(None),
        }
    }
}

// ------------------------------------------------------------------------------------------- pedido

/// Valor do cookie da sessão no pedido (os cabeçalhos Cookie juntos, como o Node os junta).
pub fn ler_cookie_sessao(cabecalhos: &HeaderMap) -> Option<String> {
    let todos: Vec<&str> = cabecalhos
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .collect();
    let texto = todos.join("; ");
    for parte in texto.split(';') {
        if let Some(i) = parte.find('=').filter(|i| *i > 0) {
            if parte[..i].trim() == COOKIE_SESSAO {
                let v = parte[i + 1..].trim();
                return (!v.is_empty()).then(|| v.to_string()); // texto
            }
        }
    }
    None
}

/// Pedido feito do próprio PC: loopback e sem passar por proxy (X-Forwarded-For).
pub fn pedido_local(req: &Request) -> bool {
    let ip = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip());
    let loopback = match ip {
        Some(IpAddr::V4(v4)) => v4 == Ipv4Addr::LOCALHOST,
        Some(IpAddr::V6(v6)) => {
            v6.is_loopback() || v6.to_ipv4_mapped() == Some(Ipv4Addr::LOCALHOST)
        }
        None => false,
    };
    loopback && !req.headers().contains_key("x-forwarded-for")
}

/// O usuário pode fazer este pedido? GET sempre; o leitor só grava a própria conta.
pub fn escrita_permitida(usuario: &Usuario, metodo: &Method, caminho: &str) -> bool {
    if metodo == Method::GET || metodo == Method::HEAD {
        return true;
    }
    if usuario.papel() != Some("leitor") {
        return true;
    }
    ESCRITAS_DO_LEITOR.contains(&caminho)
}

// ------------------------------------------------------------------------------------------- portão e extrator

/// Quem pede, já conferido pelo portão: o usuário público (sem sal/hash) ou `{email: "sistema"}` do token interno.
#[derive(Debug, Clone)]
pub struct Usuario(pub Value);

impl Usuario {
    /// None no usuário interno da coleta agendada (`{email: "sistema"}`, sem id nem papel).
    pub fn id(&self) -> Option<&str> {
        self.0.get("id").and_then(Value::as_str)
    }
    pub fn papel(&self) -> Option<&str> {
        self.0.get("papel").and_then(Value::as_str)
    }
}

/// 401 de quem não entrou: `{erro: "Entre com seu usuário", login: true}`.
pub fn sem_login() -> Response {
    Erro::novo(StatusCode::UNAUTHORIZED, MSG_SEM_LOGIN)
        .com("login", Value::Bool(true))
        .into_response()
}

impl<S: Send + Sync> FromRequestParts<S> for Usuario {
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<Usuario>()
            .cloned()
            .ok_or_else(sem_login)
    }
}

/// Portão do login (o `portao` + a checagem do leitor do `tratar` de server/server.mjs). Rota pública segue
/// sem usuário; o resto de /api e as páginas protegidas pedem sessão (401 na API e em /marca/, 302 para / nas
/// páginas); quem precisa trocar a senha só usa /api/acesso (403); o leitor não grava na API (403). Quem passa
/// segue com o [`Usuario`] nas extensões do pedido.
pub async fn portao(
    State((acesso, auditoria)): State<(Acesso, Auditoria)>,
    mut req: Request,
    next: Next,
) -> Response {
    let caminho = req.uri().path().to_string(); // texto
    let api = caminho.starts_with("/api/");
    let mut pedacos = caminho.split('/').skip(2);
    let (a, b) = (pedacos.next(), pedacos.next());
    let rota_acesso = api && a == Some("acesso");
    let publica = (rota_acesso && b.is_some_and(|b| ROTAS_PUBLICAS.contains(&b)))
        || (api && a == Some("ponte") && b.is_some_and(|b| ROTAS_PONTE_CHAVE.contains(&b)))
        || (api && a == Some("publico"))
        || (!api && !pagina_protegida(&caminho));
    if publica {
        return next.run(req).await;
    }
    let local = pedido_local(&req);
    let cabecalhos = req.headers().clone();
    let quem = bloqueando(move || acesso.quem_pede(&cabecalhos, local)).await;
    let usuario = match quem {
        Ok(Some(u)) => u,
        Ok(None) if api || caminho.starts_with("/marca/") => return sem_login(),
        Ok(None) => {
            return (
                StatusCode::FOUND,
                [(header::LOCATION, "/"), (header::CACHE_CONTROL, "no-store")],
            )
                .into_response()
        }
        Err(e) => return e.into_response(),
    };
    if verdadeiro(usuario.0.get("trocarSenha")) && !rota_acesso {
        return Erro::novo(StatusCode::FORBIDDEN, "Troque a senha antes de continuar")
            .com("trocarSenha", Value::Bool(true))
            .into_response();
    }
    if api && !escrita_permitida(&usuario, req.method(), &caminho) {
        return Erro::novo(StatusCode::FORBIDDEN, SO_LEITURA)
            .com("soLeitura", Value::Bool(true))
            .into_response();
    }
    // quem gravou o quê: método e rota, nunca o corpo (o leitor barrado e o anônimo não chegam aqui)
    if req.method() != Method::GET {
        let detalhe = json!({ "metodo": req.method().as_str(), "rota": caminho });
        auditoria
            .registrar("escrita", detalhe, crate::auditoria::por(&usuario))
            .await;
    }
    req.extensions_mut().insert(usuario);
    next.run(req).await
}

/// `/^\/(organograma|fel|fel-anexos|marca)(\/|$)/`
fn pagina_protegida(caminho: &str) -> bool {
    let resto = caminho.strip_prefix('/').unwrap_or("");
    let primeiro = resto.split('/').next().unwrap_or("");
    PAGINAS_PROTEGIDAS.contains(&primeiro)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn string_js_como_o_javascript() {
        assert_eq!(string_js(&json!(null)), "null");
        assert_eq!(string_js(&json!([1, null, "a"])), "1,,a");
        assert_eq!(string_js(&json!({ "a": 1 })), "[object Object]");
        assert_eq!(texto_ou_vazio(None), "");
        assert_eq!(texto_ou_vazio(Some(&json!(null))), "");
    }

    #[test]
    fn abas_na_ordem_do_menu() {
        assert_eq!(
            normalizar_abas(Some(&json!(["projetos", "hoje", "projetos"]))).unwrap(),
            Some(vec!["hoje", "projetos"])
        );
        assert_eq!(
            normalizar_abas(Some(&json!(["nao-existe"])))
                .unwrap_err()
                .mensagem,
            "Tela desconhecida: nao-existe"
        );
        assert_eq!(
            normalizar_abas(Some(&json!([]))).unwrap_err().mensagem,
            "Escolha pelo menos uma tela"
        );
        assert_eq!(normalizar_abas(Some(&json!(null))).unwrap(), None);
    }

    #[test]
    fn publico_tira_os_segredos() {
        let u = json!({ "id": "x", "papel": "master", "sal": "s", "hash": "h", "sessaoVersao": 1, "senhaDesde": "d" });
        assert_eq!(
            publico(&u),
            json!({ "id": "x", "papel": "master", "podeComprarZeev": true })
        );
    }

    #[test]
    fn cookie_da_sessao() {
        let mut h = HeaderMap::new();
        h.insert(
            header::COOKIE,
            "a=1; central_sessao= abc.def ; b=2".parse().unwrap(),
        );
        assert_eq!(ler_cookie_sessao(&h).as_deref(), Some("abc.def"));
        h.insert(header::COOKIE, "central_sessao=".parse().unwrap());
        assert_eq!(ler_cookie_sessao(&h), None);
    }

    #[test]
    fn paginas_protegidas() {
        assert!(pagina_protegida("/organograma"));
        assert!(pagina_protegida("/fel-anexos/a.pdf"));
        assert!(!pagina_protegida("/felino"));
        assert!(!pagina_protegida("/"));
    }
}
