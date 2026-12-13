//! Front compilado, app Gestão FEL (/fel) e arquivos da marca (/marca/<chave>), como o `estatico` e o `despachar` de
//! server/server.mjs: o método não importa (um POST numa página do front recebe a página; HEAD manda os cabeçalhos do
//! GET sem corpo), nunca ETag, Last-Modified, Accept-Ranges, 304 ou 206, o HTML sai sem cache e o resto como
//! imutável (o nome do asset leva o hash do build).

use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::Value;

use crate::app::Estado;
use crate::config_central;
use crate::erro::Erro;
use crate::log::Log;
use crate::rotas::colecoes::decodificar;

const ASSET_SUMIU: &str = "Arquivo não existe mais; a Central foi recompilada";
const SEM_FRONT: &str = "Front não compilado. Rode: npm run build";
const MARCA_NAO_CONFIGURADA: &str = "Arquivo da marca não configurado";
const MARCA_NAO_ENCONTRADA: &str = "Arquivo da marca não encontrado";
const IMUTAVEL: &str = "public, max-age=31536000, immutable";

/// A tabela `TIPOS` de server/rotas/http.mjs (a extensão com o ponto, minúscula como no Node; o resto é binário).
pub fn tipo(ext: &str) -> &'static str {
    match ext {
        ".html" => "text/html; charset=utf-8",
        ".js" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" => "application/json; charset=utf-8",
        ".png" => "image/png",
        ".webp" => "image/webp",
        ".svg" => "image/svg+xml",
        ".ico" => "image/x-icon",
        ".woff2" => "font/woff2",
        ".pdf" => "application/pdf",
        ".jpg" => "image/jpeg",
        ".jpeg" => "image/jpeg",
        ".xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

/// `path.extname`: do último ponto do nome até o fim; nome que só começa com ponto não tem extensão.
fn extensao(nome: &str) -> &str {
    match nome.rfind('.') {
        Some(i) if i > 0 => &nome[i..],
        _ => "",
    }
}

/// Fallback do roteador: /api/* sem rota é 404 JSON; o resto é o front, a marca ou o app FEL.
pub async fn atender(State(estado): State<Estado>, req: Request<Body>) -> Response {
    let caminho = req.uri().path();
    if caminho.starts_with("/api/") {
        return Erro::novo(StatusCode::NOT_FOUND, "Rota inexistente").into_response();
    }
    // só o GET entra nestas duas (HEAD e o resto caem no front, como no Node)
    if req.method() == Method::GET {
        if let Some(chave) = caminho.strip_prefix("/marca/") {
            if !chave.is_empty() && chave.bytes().all(|c| c.is_ascii_alphanumeric()) {
                return marca(&estado.log, chave).await;
            }
        }
        if caminho == "/fel" {
            let busca = req
                .uri()
                .query()
                .map(|q| format!("?{q}")) // texto
                .unwrap_or_default();
            return (
                StatusCode::MOVED_PERMANENTLY,
                [(header::LOCATION, format!("/fel/{busca}"))], // texto
            )
                .into_response();
        }
        if caminho.starts_with("/fel/") {
            return servir(&estado.dist_fel, "/fel", req.method(), caminho).await;
        }
    }
    servir(&estado.dist, "", req.method(), caminho).await
}

/// O `path.normalize` de um caminho absoluto: sem `.` e `..`, nunca sobe da raiz. Pedaço com `\` ou `:` não é
/// nome de arquivo do dist (no Windows seriam separador e unidade): devolve `None`, que é arquivo inexistente.
fn juntar(raiz: &Path, rel: &str) -> Option<PathBuf> {
    let mut pedacos: Vec<&str> = Vec::new();
    for p in rel.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                pedacos.pop();
            }
            _ if p.contains(['\\', ':', '\0']) => return None,
            _ => pedacos.push(p),
        }
    }
    Some(pedacos.iter().fold(raiz.to_path_buf(), |a, p| a.join(p)))
}

fn pagina(
    codigo: StatusCode,
    tipo: &str,
    cache: Option<&'static str>,
    corpo: Vec<u8>,
    head: bool,
) -> Response {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = codigo;
    let h = r.headers_mut();
    if let Ok(v) = HeaderValue::from_str(tipo) {
        h.insert(header::CONTENT_TYPE, v);
    }
    if let Some(c) = cache {
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static(c));
    }
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(corpo.len()));
    if !head {
        *r.body_mut() = Body::from(corpo);
    }
    r
}

/// Arquivo de `raiz` (o `estatico` de server/server.mjs, sem guardar o `Request` porque o corpo não atravessa o `await`); `prefixo` é o trecho do endereço que não faz parte do
/// caminho (`/fel`). Asset que sumiu é 404, rota do front cai no index.html e sem index.html é 503.
pub async fn servir(raiz: &Path, prefixo: &str, metodo: &Method, caminho: &str) -> Response {
    let head = metodo == Method::HEAD;
    let decodificado = decodificar(caminho).unwrap_or_default();
    let mut rel = decodificado.get(prefixo.len()..).unwrap_or("").to_string(); // texto
    if rel.is_empty() || rel == "/" {
        rel = "/index.html".to_string(); // texto
    }
    if let Some(arq) = juntar(raiz, &rel) {
        if let Some(r) = ler(&arq, head).await {
            return r;
        }
    }
    // asset com hash que não existe mais (build novo): 404 claro, para o front recarregar em vez de receber HTML
    if rel.starts_with("/assets/") {
        return Erro::novo(StatusCode::NOT_FOUND, ASSET_SUMIU).into_response();
    }
    // rotas do front (SPA) caem no index.html do app servido
    if let Some(r) = ler(&raiz.join("index.html"), head).await {
        return r;
    }
    pagina(
        StatusCode::SERVICE_UNAVAILABLE,
        "text/plain; charset=utf-8",
        None,
        SEM_FRONT.as_bytes().to_vec(),
        head,
    )
}

/// O arquivo com os cabeçalhos do front; `None` se não existir (ou for pasta).
async fn ler(arq: &Path, head: bool) -> Option<Response> {
    let corpo = tokio::fs::read(arq).await.ok()?;
    let nome = arq.file_name()?.to_string_lossy();
    let ext = extensao(&nome);
    let cache = if ext == ".html" { "no-cache" } else { IMUTAVEL };
    Some(pagina(StatusCode::OK, tipo(ext), Some(cache), corpo, head))
}

/// O `path.resolve` sem tocar no disco: relativo parte da pasta de trabalho, `.` e `..` resolvidos.
fn resolver(base: &Path, p: &str) -> PathBuf {
    let bruto = if Path::new(p).is_absolute() {
        PathBuf::from(p)
    } else {
        base.join(p)
    };
    let mut saida = PathBuf::new();
    for c in bruto.components() {
        match c {
            Component::ParentDir => {
                saida.pop();
            }
            Component::CurDir => {}
            outro => saida.push(outro.as_os_str()),
        }
    }
    saida
}

/// `arquivoMarca` de server/config.mjs: o arquivo da chave dentro de `marca.pasta`, ou a mensagem do erro.
fn arquivo_marca(chave: &str) -> Result<PathBuf, String> {
    let nome = config_central::campo(&format!("marca.arquivos.{chave}")) // texto
        .map_err(|e| e.to_string())? // texto
        .and_then(Value::as_str)
        .filter(|n| !n.is_empty())
        .ok_or_else(|| {
            format!("Falta marca.arquivos.{chave} em config/central.json (veja config/central.exemplo.json)") // texto
        })?;
    let pasta = config_central::campo("marca.pasta")
        .map_err(|e| e.to_string())? // texto
        .and_then(Value::as_str)
        .ok_or_else(|| "marca.pasta ausente".to_string())?; // texto
    let pasta = resolver(&config_central::raiz_app(), pasta);
    let arq = resolver(&pasta, nome);
    if arq == pasta || !arq.starts_with(&pasta) {
        return Err(format!(
            // texto
            "marca.arquivos.{chave} aponta para fora da pasta da marca"
        ));
    }
    if !arq.exists() {
        return Err(format!(
            // texto
            "Falta o arquivo da marca \"{nome}\" (marca.arquivos.{chave}) em {}",
            pasta.display()
        ));
    }
    Ok(arq)
}

/// GET /marca/<chave>: arquivo da pasta da marca (logo, ícone), só com sessão (o portão já barrou o anônimo).
pub async fn marca(log: &Log, chave: &str) -> Response {
    let arq = match arquivo_marca(chave) {
        Ok(a) => a,
        Err(e) => {
            // o detalhe (chave, pasta) fica só no log do servidor
            log.logar("aviso", "marca", &e, Value::Null);
            return Erro::novo(StatusCode::NOT_FOUND, MARCA_NAO_CONFIGURADA).into_response();
        }
    };
    let Ok(corpo) = tokio::fs::read(&arq).await else {
        return Erro::novo(StatusCode::NOT_FOUND, MARCA_NAO_ENCONTRADA).into_response();
    };
    let ext = arq
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy().to_ascii_lowercase())) // texto
        .unwrap_or_default();
    let mut r = pagina(
        StatusCode::OK,
        tipo(&ext),
        Some("private, max-age=3600"),
        corpo,
        false,
    );
    r.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    r
}
