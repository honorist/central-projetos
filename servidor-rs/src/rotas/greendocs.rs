//! Rotas do GreenDocs (server/rotas/integracoes.mjs e projetos-arquivos.mjs):
//!   GET /api/greendocs/termo?texto=<número>   procura o documento pelo número (janela do termo, tela Hoje)
//!   GET /api/greendocs/arquivo/<docId>        o arquivo do documento, para abrir dentro da Central (só PDF e imagem
//!                                             inline; ver [`resposta_arquivo`])
//!   GET /api/arquivos-baixados                o que as integrações já baixaram para as pastas dos projetos
//!
//! O GreenDocs só abre no PC (o módulo do MCP e a senha do cofre estão lá). Na nuvem as duas primeiras vão ao PC pela
//! ponte (ações `greendocs:termo` e `greendocs:arquivo`, atendidas pelo `atenderAcaoGreendocs` de
//! server/greendocs-nuvem.mjs); no PC, pelo ajudante `greendocs` (servidor-rs/ajudante/greendocs.mjs), que roda o
//! `entrarGreendocs` de sempre. O que não é destas rotas segue para as coleções genéricas, como no Node.

use std::path::Path;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::config_central;
use crate::erro::{json as responder, Erro};
use crate::js;
use crate::orientacoes::anexos::{encode_uri_component, extensao};
use crate::ponte::Ponte;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};
use crate::rotas::credenciais::Lugar;
use crate::rotas::projetos::parametro;

/// Sem a chave da ponte, na nuvem: o GreenDocs não tem como ser lido.
pub const SEM_PONTE: &str =
    "A ponte com o PC não está configurada: o GreenDocs só abre no PC do trabalho";
/// O PC não respondeu no prazo.
pub const PC_NAO_RESPONDEU: &str = "O PC do trabalho não respondeu a tempo";
/// O `ESPERA_PREVIA_MS` de server/greendocs-nuvem.mjs: ler o GreenDocs leva segundos.
const ESPERA_PONTE: Duration = Duration::from_secs(3 * 60);
/// Login e uma leitura (ou um download) no GreenDocs.
const PRAZO_AJUDANTE: Duration = Duration::from_secs(3 * 60);
const AJUDANTE: &str = "greendocs";
/// A pasta temporária que o ajudante cria para o arquivo (o Rust lê e apaga).
const PREFIXO_TEMP: &str = "central-greendocs-";

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/greendocs/{*resto}", any(greendocs))
        .route("/api/arquivos-baixados", any(baixados))
        .route("/api/arquivos-baixados/", any(baixados))
        .route("/api/arquivos-baixados/{*resto}", any(baixados))
}

/// Por onde o GreenDocs é lido: a ponte (nuvem) ou o ajudante (PC).
pub enum Via<'a> {
    Ponte(&'a Ponte, Duration),
    Ajudante(&'a Lugar),
}

fn pedaco(p: &[String], i: usize) -> &str {
    p.get(i).map(String::as_str).unwrap_or("")
}

async fn greendocs(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    };
    let (b, c) = (pedaco(&p, 3), pedaco(&p, 4));
    let get = req.method() == Method::GET;
    let lugar = Lugar::do_servidor(&estado.local, &estado.dados);
    let via = match estado.ponte.as_deref() {
        Some(ponte) => Via::Ponte(ponte, ESPERA_PONTE),
        None => Via::Ajudante(&lugar),
    };
    if b == "termo" && get {
        let consulta = req.uri().query().unwrap_or("");
        let texto = parametro(consulta, "texto").unwrap_or_default();
        return rota_termo(via, &texto).await;
    }
    if b == "arquivo" && get && !c.is_empty() && c.bytes().all(|x| x.is_ascii_digit()) {
        return resposta_arquivo(arquivo(via, c).await);
    }
    despachar(
        State(estado.banco.clone()),
        State(estado.auditoria.clone()),
        eu,
        req,
    )
    .await
}

/// O termo: menos de 5 caracteres (depois de aparado) é o 400 com o exemplo do número; falha é o 502 do Node.
async fn rota_termo(via: Via<'_>, texto: &str) -> Response {
    let texto = texto.trim_matches(js::espaco);
    if texto.encode_utf16().count() < 5 {
        let codigo = match config_central::campo("empresa.codigoDocumento") {
            Ok(v) => js::texto(v),
            Err(e) => return Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        };
        return Erro::novo(
            StatusCode::BAD_REQUEST,
            format!("Digite o número do documento (ex.: 000-U-{codigo}-0001)"), // texto
        )
        .into_response();
    }
    resposta_termo(termo(via, texto).await)
}

fn resposta_termo(r: Result<Value, String>) -> Response {
    match r {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(m) => Erro::novo(
            StatusCode::BAD_GATEWAY,
            format!("O GreenDocs não respondeu: {m}"), // texto
        )
        .into_response(),
    }
}

/// O tipo que pode abrir no navegador: só PDF, PNG e JPEG, e só quando o tipo que o GreenDocs mandou e a extensão do
/// nome concordam. `None` para o resto (HTML, SVG, tipo e extensão que não batem).
fn tipo_inline(nome: &str, tipo: &str) -> Option<&'static str> {
    let essencia = tipo
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let ext = extensao(nome).to_lowercase();
    match (essencia.as_str(), ext.as_str()) {
        ("application/pdf", ".pdf") => Some("application/pdf"),
        ("image/png", ".png") => Some("image/png"),
        ("image/jpeg", ".jpg" | ".jpeg") => Some("image/jpeg"),
        _ => None,
    }
}

/// O arquivo do GreenDocs, guardado 10 min só no navegador (como o Node). Desvio do Node, de propósito: o tipo vem
/// de fora, e o Node o mandava inline como veio (um HTML do GreenDocs abriria no domínio da Central). Aqui só PDF,
/// PNG e JPEG abrem inline; o resto baixa como binário. Sempre `nosniff`; fora do PDF (o leitor do navegador não
/// abre em sandbox), também `Content-Security-Policy: sandbox`.
fn resposta_arquivo(r: Result<(String, String, Vec<u8>), String>) -> Response {
    let (nome, tipo, corpo) = match r {
        Ok(x) => x,
        Err(m) => return Erro::novo(StatusCode::BAD_GATEWAY, m).into_response(),
    };
    let inline = tipo_inline(&nome, &tipo);
    let mut resp = Response::new(Body::from(corpo));
    let h = resp.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(inline.unwrap_or("application/octet-stream")),
    );
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=600"),
    );
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if inline != Some("application/pdf") {
        h.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("sandbox"),
        );
    }
    let modo = if inline.is_some() {
        "inline"
    } else {
        "attachment"
    };
    let disposicao = format!("{modo}; filename*=UTF-8''{}", encode_uri_component(&nome)); // texto
    if let Ok(v) = HeaderValue::from_str(&disposicao) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    resp
}

/// O `pedir` das ações pela ponte: sem a chave, [`SEM_PONTE`]; sem resposta no prazo, [`PC_NAO_RESPONDEU`]; o erro
/// do PC (ou da fila) como veio.
async fn pela_ponte(
    ponte: &Ponte,
    espera: Duration,
    tarefa: &str,
    carga: Value,
) -> Result<Value, String> {
    if !ponte.tem_chave() {
        return Err(SEM_PONTE.into());
    }
    ponte
        .acao(tarefa, carga, espera)
        .await?
        .ok_or_else(|| PC_NAO_RESPONDEU.into())
}

/// O ajudante no PC; a falha dele nunca traz o stderr (o ajudante abre o cofre).
async fn pelo_ajudante(lugar: &Lugar, pedido: Value) -> Result<Value, String> {
    ajudante::rodar_com_uso(
        &lugar.pasta,
        AJUDANTE,
        &pedido,
        PRAZO_AJUDANTE,
        &lugar.ambiente,
    )
    .await
    .resultado
    .map_err(|f| f.mensagem)
}

/// `documentosPorNumero(texto)` do GreenDocs logado.
pub async fn termo(via: Via<'_>, texto: &str) -> Result<Value, String> {
    match via {
        Via::Ponte(p, espera) => {
            pela_ponte(p, espera, "greendocs:termo", json!({ "texto": texto })).await
        }
        Via::Ajudante(l) => pelo_ajudante(l, json!({ "acao": "termo", "texto": texto })).await,
    }
}

fn texto_de(r: &Value, k: &str) -> Result<String, String> {
    r.get(k)
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| format!("resposta sem {k}")) // texto
}

/// `arquivoGreendocs(Number(docId))`: o nome, o tipo e o conteúdo. Pela ponte o conteúdo vem em base64; pelo
/// ajudante, num arquivo da pasta temporária, que sai daqui apagado.
pub async fn arquivo(via: Via<'_>, doc_id: &str) -> Result<(String, String, Vec<u8>), String> {
    match via {
        Via::Ponte(p, espera) => {
            let r = pela_ponte(p, espera, "greendocs:arquivo", json!({ "docId": doc_id })).await?;
            let corpo = js::base64_do_node(&texto_de(&r, "base64")?);
            Ok((texto_de(&r, "nome")?, texto_de(&r, "tipo")?, corpo))
        }
        Via::Ajudante(l) => {
            let r = pelo_ajudante(l, json!({ "acao": "arquivo", "docId": doc_id })).await?;
            let arq = std::path::PathBuf::from(texto_de(&r, "arquivo")?);
            let lido = tokio::fs::read(&arq).await;
            apagar_temporario(&arq).await;
            let corpo = lido.map_err(|e| e.to_string())?; // texto
            Ok((texto_de(&r, "nome")?, texto_de(&r, "tipo")?, corpo))
        }
    }
}

/// Apaga a pasta temporária do arquivo que o ajudante gravou (só a dele, pelo prefixo).
async fn apagar_temporario(arq: &Path) {
    if let Some(dir) = arq.parent() {
        let nome = dir.file_name().map(|n| n.to_string_lossy());
        if nome.is_some_and(|n| n.starts_with(PREFIXO_TEMP)) {
            let _ = tokio::fs::remove_dir_all(dir).await;
        }
    }
}

/// `lerBaixados`: o JSON de `arquivos-baixados.json`; ausente ou ilegível é `{}`.
async fn baixados(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    if req.method() != Method::GET {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    }
    let arquivos = Arquivos::novo(estado.dados.clone());
    let lido = match arquivos.caminho("arquivos-baixados.json") {
        Ok(arq) => tokio::fs::read(arq).await.ok(),
        Err(_) => None,
    };
    let v = lido
        .and_then(|b| serde_json::from_str::<Value>(&String::from_utf8_lossy(&b)).ok())
        .unwrap_or_else(|| Value::Object(Map::new()));
    responder(StatusCode::OK, &v)
}

#[cfg(test)]
mod testes {
    use super::*;
    use axum::body::to_bytes;
    use std::ffi::OsString;

    /// Um ajudante greendocs.mjs falso numa pasta temporária, com o comum.mjs de verdade.
    fn ajudante_falso(raiz: &Path, corpo: &str) -> Lugar {
        let pasta = raiz.join("ajudante");
        std::fs::create_dir_all(&pasta).unwrap();
        let comum = Path::new(env!("CARGO_MANIFEST_DIR")).join("ajudante/comum.mjs");
        std::fs::copy(comum, pasta.join("comum.mjs")).unwrap();
        std::fs::write(
            pasta.join("greendocs.mjs"),
            format!(
                "import fs from \"node:fs\"\nimport {{ atender }} from \"./comum.mjs\"\nawait atender(async p => {{\n  fs.appendFileSync(new URL(\"./chamadas.jsonl\", import.meta.url), JSON.stringify(p) + \"\\n\")\n  {corpo}\n}})\n" // texto
            ),
        )
        .unwrap();
        Lugar {
            pasta,
            ambiente: vec![("CENTRAL_TESTE_RAIZ".into(), Some(OsString::from(raiz)))],
        }
    }

    async fn corpo_json(r: Response) -> (u16, Value) {
        let st = r.status().as_u16();
        let b = to_bytes(r.into_body(), usize::MAX).await.unwrap();
        (st, serde_json::from_slice(&b).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn termo_sem_greendocs_502() {
        let t = tempfile::tempdir().unwrap();
        let l = ajudante_falso(
            t.path(),
            r#"throw new Error("Não achei o .env do MCP do GreenDocs")"#,
        );
        let r = termo(Via::Ajudante(&l), "000-U-XXX-0001").await;
        assert_eq!(r, Err("Não achei o .env do MCP do GreenDocs".into()));
        assert_eq!(
            corpo_json(resposta_termo(r)).await,
            (
                502,
                json!({ "erro": "O GreenDocs não respondeu: Não achei o .env do MCP do GreenDocs" })
            )
        );
        let chamada = std::fs::read_to_string(t.path().join("ajudante/chamadas.jsonl")).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(chamada.trim()).unwrap(),
            json!({ "acao": "termo", "texto": "000-U-XXX-0001" })
        );
        // o ajudante que quebra sem responder: a mensagem não traz o que ele escreveu no stderr
        let l = ajudante_falso(
            t.path(),
            r#"process.stderr.write("senha-secreta-de-teste\n"); process.exit(3)"#,
        );
        let Err(m) = termo(Via::Ajudante(&l), "000-U-XXX-0001").await else {
            panic!("tinha de falhar");
        };
        assert!(!m.contains("senha-secreta-de-teste"), "{m}");
    }

    #[tokio::test]
    async fn arquivo_pelo_ajudante_le_e_apaga_o_temporario() {
        let t = tempfile::tempdir().unwrap();
        let l = ajudante_falso(
            t.path(),
            r#"const dir = fs.mkdtempSync(process.env.CENTRAL_TESTE_RAIZ + "/central-greendocs-")
  fs.writeFileSync(dir + "/arquivo", "%PDF-1.4 doc")
  return { arquivo: dir + "/arquivo", tipo: "application/pdf", nome: "Doc A.pdf" }"#,
        );
        let r = arquivo(Via::Ajudante(&l), "12345").await;
        assert_eq!(
            r,
            Ok((
                "Doc A.pdf".into(),
                "application/pdf".into(),
                b"%PDF-1.4 doc".to_vec()
            ))
        );
        let sobras: Vec<_> = std::fs::read_dir(t.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(PREFIXO_TEMP))
            .collect();
        assert!(sobras.is_empty());
        let resp = resposta_arquivo(r);
        assert_eq!(resp.status(), StatusCode::OK);
        let h = resp.headers();
        assert_eq!(h[header::CONTENT_TYPE], "application/pdf");
        assert_eq!(h[header::CACHE_CONTROL], "private, max-age=600");
        assert_eq!(
            h[header::CONTENT_DISPOSITION],
            "inline; filename*=UTF-8''Doc%20A.pdf"
        );
        // falha: 502 com a mensagem
        assert_eq!(
            corpo_json(resposta_arquivo(Err(
                "Documento não encontrado no GreenDocs.".into()
            )))
            .await,
            (
                502,
                json!({ "erro": "Documento não encontrado no GreenDocs." })
            )
        );
    }

    #[tokio::test]
    async fn termo_e_arquivo_pela_ponte() {
        let t = tempfile::tempdir().unwrap();
        let sem_chave = Ponte::de_teste(t.path(), false).await;
        assert_eq!(
            termo(Via::Ponte(&sem_chave, Duration::ZERO), "000-U-XXX-0001").await,
            Err(SEM_PONTE.into())
        );
        let t = tempfile::tempdir().unwrap();
        let ponte = Ponte::de_teste(t.path(), true).await;
        // PC calado
        assert_eq!(
            termo(
                Via::Ponte(&ponte, Duration::from_millis(50)),
                "000-U-XXX-0001"
            )
            .await,
            Err(PC_NAO_RESPONDEU.into())
        );
        let p = ponte.proximo(None).unwrap();
        assert_eq!(p["tarefa"], "greendocs:termo");
        assert_eq!(p["carga"], json!({ "texto": "000-U-XXX-0001" }));
        // o PC responde: o termo volta como veio
        let pc = ponte.clone();
        let atender = tokio::spawn(async move {
            for _ in 0..100 {
                if let Some(p) = pc.proximo(None) {
                    let id = p["id"].as_str().unwrap().to_string(); // texto
                    let resultado = if p["tarefa"] == "greendocs:termo" {
                        json!([{ "id": 7, "numero": "000-U-XXX-0001" }])
                    } else {
                        json!({ "nome": "Doc.pdf", "tipo": "application/pdf", "base64": "JVBERi0xLjQ=" })
                    };
                    pc.concluir(&id, true, None, Some(resultado));
                    return p;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("nenhum pedido chegou");
        });
        assert_eq!(
            termo(Via::Ponte(&ponte, Duration::from_secs(5)), "000-U-XXX-0001").await,
            Ok(json!([{ "id": 7, "numero": "000-U-XXX-0001" }]))
        );
        atender.await.unwrap();
        let pc = ponte.clone();
        let atender = tokio::spawn(async move {
            for _ in 0..100 {
                if let Some(p) = pc.proximo(None) {
                    let id = p["id"].as_str().unwrap().to_string(); // texto
                    pc.concluir(
                        &id,
                        true,
                        None,
                        Some(json!({ "nome": "Doc.pdf", "tipo": "application/pdf", "base64": "JVBERi0xLjQ=" })),
                    );
                    return p;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("nenhum pedido chegou");
        });
        assert_eq!(
            arquivo(Via::Ponte(&ponte, Duration::from_secs(5)), "12345").await,
            Ok((
                "Doc.pdf".into(),
                "application/pdf".into(),
                b"%PDF-1.4".to_vec()
            ))
        );
        let p = atender.await.unwrap();
        assert_eq!(p["tarefa"], "greendocs:arquivo");
        assert_eq!(p["carga"], json!({ "docId": "12345" }));
        // erro do PC: a mensagem dele
        let pc = ponte.clone();
        tokio::spawn(async move {
            for _ in 0..100 {
                if let Some(p) = pc.proximo(None) {
                    let id = p["id"].as_str().unwrap().to_string(); // texto
                    pc.concluir(
                        &id,
                        false,
                        Some("Documento não encontrado no GreenDocs.".into()),
                        None,
                    );
                    return;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        });
        assert_eq!(
            arquivo(Via::Ponte(&ponte, Duration::from_secs(5)), "999").await,
            Err("Documento não encontrado no GreenDocs.".into())
        );
    }

    #[test]
    fn arquivo_do_greendocs_sem_render_perigoso() {
        let ok = |nome: &str, tipo: &str| {
            resposta_arquivo(Ok((nome.into(), tipo.into(), b"x".to_vec())))
        };
        let cab = |r: &Response, n: header::HeaderName| {
            r.headers().get(n).map(|v| v.to_str().unwrap().to_string()) // texto
        };
        // PDF: inline, nosniff, sem sandbox (o leitor de PDF do navegador não abre em sandbox)
        let r = ok("Doc.pdf", "application/pdf");
        assert_eq!(
            cab(&r, header::CONTENT_TYPE).as_deref(),
            Some("application/pdf")
        );
        assert!(cab(&r, header::CONTENT_DISPOSITION)
            .unwrap()
            .starts_with("inline;"));
        assert_eq!(
            cab(&r, header::X_CONTENT_TYPE_OPTIONS).as_deref(),
            Some("nosniff")
        );
        assert_eq!(cab(&r, header::CONTENT_SECURITY_POLICY), None);
        // PNG: inline com sandbox
        let r = ok("Foto.PNG", "image/png");
        assert_eq!(cab(&r, header::CONTENT_TYPE).as_deref(), Some("image/png"));
        assert!(cab(&r, header::CONTENT_DISPOSITION)
            .unwrap()
            .starts_with("inline;"));
        assert_eq!(
            cab(&r, header::CONTENT_SECURITY_POLICY).as_deref(),
            Some("sandbox")
        );
        assert_eq!(
            cab(&r, header::X_CONTENT_TYPE_OPTIONS).as_deref(),
            Some("nosniff")
        );
        // HTML e SVG (e tipo e extensão que não batem): download binário, nosniff e sandbox
        for (nome, tipo) in [
            ("pagina.html", "text/html; charset=utf-8"),
            ("desenho.svg", "image/svg+xml"),
            ("pagina.pdf", "text/html"),
            ("Doc.html", "application/pdf"),
            ("foto.jpg", "image/png"),
        ] {
            let r = ok(nome, tipo);
            assert_eq!(
                cab(&r, header::CONTENT_TYPE).as_deref(),
                Some("application/octet-stream"),
                "{nome}"
            );
            assert!(
                cab(&r, header::CONTENT_DISPOSITION)
                    .unwrap()
                    .starts_with("attachment;"),
                "{nome}"
            );
            assert_eq!(
                cab(&r, header::X_CONTENT_TYPE_OPTIONS).as_deref(),
                Some("nosniff")
            );
            assert_eq!(
                cab(&r, header::CONTENT_SECURITY_POLICY).as_deref(),
                Some("sandbox")
            );
        }
        // JPEG com parâmetro e maiúsculas no tipo
        let r = ok("foto.jpeg", "Image/JPEG; q=1");
        assert_eq!(cab(&r, header::CONTENT_TYPE).as_deref(), Some("image/jpeg"));
        assert!(cab(&r, header::CONTENT_DISPOSITION)
            .unwrap()
            .starts_with("inline;"));
    }
}
