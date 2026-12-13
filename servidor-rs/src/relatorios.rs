//! Relatórios (etapa 8): report mensal, prévia, slides e páginas do organograma. Os geradores continuam em Node
//! (ajudante/relatorios.mjs importa server/, sem cópia); o ajudante grava o arquivo como o Node grava e devolve o
//! caminho, que o Rust confere e manda com os cabeçalhos do `enviarArquivo` de server/rotas/http.mjs.
//! Os caminhos aqui vêm do gerador (pasta dos reports, tmpdir, pasta da programação), fora da pasta de dados: não
//! passam por `Arquivos::caminho`, só pela conferência de [`gerar_arquivo`].

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::body::Body;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use serde_json::Value;

use crate::ajudante::{self, Falha};
use crate::orientacoes::anexos::encode_uri_component;

/// O script `servidor-rs/ajudante/relatorios.mjs`.
pub const AJUDANTE: &str = "relatorios";
/// Report, slide da programação e slide do organograma (o Node não tem prazo; aqui evita ajudante preso).
pub const PRAZO_GERAR: Duration = Duration::from_secs(180);
/// Prévia: os dois `execFile` de 180 s do `exportarSlides` e folga.
pub const PRAZO_PREVIA: Duration = Duration::from_secs(420);
/// Páginas HTML do organograma.
pub const PRAZO_PAGINA: Duration = Duration::from_secs(30);
pub const TIPO_PPTX: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/// O ajudante respondeu sem um caminho absoluto de arquivo comum (mensagem só do Rust).
pub const SEM_ARQUIVO: &str = "O ajudante de relatórios não devolveu o arquivo";

/// Roda o ajudante com `pedido` e devolve o `r.arquivo` que ele gravou: texto, absoluto e arquivo comum; senão
/// `Falha` com [`SEM_ARQUIVO`]. Erro do gerador volta como veio (mensagem e classes).
pub async fn gerar_arquivo(
    pasta: &Path,
    pedido: &Value,
    prazo: Duration,
) -> Result<PathBuf, Falha> {
    let r = ajudante::rodar_em(pasta, AJUDANTE, pedido, prazo).await?;
    let sem_arquivo = || Falha::nova(SEM_ARQUIVO);
    let arquivo = PathBuf::from(
        r.get("arquivo")
            .and_then(Value::as_str)
            .ok_or_else(sem_arquivo)?,
    );
    if !arquivo.is_absolute() {
        return Err(sem_arquivo());
    }
    match tokio::fs::metadata(&arquivo).await {
        Ok(m) if m.is_file() => Ok(arquivo),
        _ => Err(sem_arquivo()),
    }
}

/// O 200 do `enviarArquivo` do Node: `Content-Type`, `Cache-Control: no-store`, `Content-Disposition` com o nome
/// do arquivo e, com `com_x_arquivo`, o `X-Arquivo`. Desvios do Node, pela origem pública: `nosniff` sempre (as
/// fotos do report são bytes enviados por usuário) e o `X-Arquivo` só com o nome, não o caminho inteiro (que
/// mostraria a pasta do servidor; a tela tira dele só o nome). Erro de leitura volta para a rota.
pub async fn enviar_arquivo(
    arquivo: &Path,
    tipo: &str,
    inline: bool,
    com_x_arquivo: bool,
) -> std::io::Result<Response> {
    let conteudo = tokio::fs::read(arquivo).await?;
    let nome = arquivo
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    let modo = if inline { "inline" } else { "attachment" };
    let disposicao = format!("{modo}; filename*=UTF-8''{}", encode_uri_component(&nome)); // texto
    let mut r = Response::new(Body::from(conteudo));
    *r.status_mut() = StatusCode::OK;
    let h = r.headers_mut();
    if let Ok(v) = HeaderValue::from_str(tipo) {
        h.insert(header::CONTENT_TYPE, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    // o encodeURIComponent só deixa ASCII visível: o valor sempre vale como cabeçalho
    if let Ok(v) = HeaderValue::from_str(&disposicao) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    if com_x_arquivo {
        if let Ok(v) = HeaderValue::from_str(&encode_uri_component(&nome)) {
            h.insert("x-arquivo", v);
        }
    }
    Ok(r)
}

#[cfg(test)]
mod testes {
    use super::*;
    use axum::http::{header, StatusCode};
    use serde_json::json;
    use std::path::Path;
    use std::time::Duration;

    const COMUM: &str = include_str!("../ajudante/comum.mjs");

    /// Pasta com o comum.mjs de verdade e um `relatorios.mjs` falso.
    fn falso(corpo: &str) -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("comum.mjs"), COMUM).unwrap();
        std::fs::write(t.path().join("relatorios.mjs"), corpo).unwrap();
        t
    }

    /// Falso que responde `r` (texto JS) sem gerar nada.
    fn falso_que_responde(r: &str) -> tempfile::TempDir {
        falso(&format!(
            "import {{ atender }} from \"./comum.mjs\"\nawait atender(async () => ({r}))\n"
        ))
    }

    const PRAZO: Duration = Duration::from_secs(30);

    #[tokio::test]
    async fn devolve_o_caminho_do_arquivo() {
        let t = falso(
            r#"import fs from "node:fs"
import { fileURLToPath } from "node:url"
import { atender } from "./comum.mjs"
await atender(async () => {
  const arquivo = fileURLToPath(new URL("./Equipe de teste.pptx", import.meta.url))
  fs.writeFileSync(arquivo, "pptx de mentira")
  return { arquivo }
})
"#,
        );
        let r = gerar_arquivo(t.path(), &json!({ "acao": "organograma-pptx" }), PRAZO).await;
        let esperado = t.path().join("Equipe de teste.pptx");
        assert_eq!(
            r.map(|p| std::fs::canonicalize(p).unwrap()),
            Ok(std::fs::canonicalize(esperado).unwrap())
        );
    }

    #[tokio::test]
    async fn caminho_ruim_e_sem_arquivo() {
        for r in [
            r#"{ arquivo: "/nao/existe.pptx" }"#,
            r#"{ arquivo: "relativo.pptx" }"#,
            "{ arquivo: 5 }",
            "{}",
        ] {
            let t = falso_que_responde(r);
            let f = gerar_arquivo(t.path(), &json!({ "acao": "report" }), PRAZO)
                .await
                .unwrap_err();
            assert_eq!(f.mensagem, SEM_ARQUIVO, "{r}");
        }
        // uma pasta no lugar do arquivo também não serve
        let t = falso_que_responde(r#"{ arquivo: "/tmp" }"#);
        let f = gerar_arquivo(t.path(), &json!({}), PRAZO)
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, SEM_ARQUIVO);
    }

    #[tokio::test]
    async fn erro_do_gerador_passa_igual() {
        let t = falso(
            r#"import { atender } from "./comum.mjs"
await atender(async () => { throw new Error("Cliente sem nome") })
"#,
        );
        let f = gerar_arquivo(t.path(), &json!({ "acao": "report" }), PRAZO)
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "Cliente sem nome");
        assert_eq!(f.erro_do_tratar().status, StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[tokio::test]
    async fn gerador_que_trava_morre_no_prazo() {
        let t = falso(
            r#"import fs from "node:fs"
fs.writeFileSync(new URL("./pid.txt", import.meta.url), String(process.pid))
setTimeout(() => {}, 60000)
"#,
        );
        let inicio = std::time::Instant::now();
        let f = gerar_arquivo(
            t.path(),
            &json!({ "acao": "report" }),
            Duration::from_secs(1),
        )
        .await
        .unwrap_err();
        assert!(
            inicio.elapsed() < Duration::from_secs(5),
            "{:?}",
            inicio.elapsed()
        );
        assert!(f.mensagem.contains("passou de 1 s"), "{}", f.mensagem);
        let pid = std::fs::read_to_string(t.path().join("pid.txt")).unwrap();
        #[cfg(unix)]
        assert!(
            !Path::new(&format!("/proc/{pid}")).exists(),
            "pid {pid} vivo"
        );
        let _ = pid;

        // o pedido seguinte gera normal
        let outro = falso(
            r#"import fs from "node:fs"
import { fileURLToPath } from "node:url"
import { atender } from "./comum.mjs"
await atender(async () => {
  const arquivo = fileURLToPath(new URL("./depois.pptx", import.meta.url))
  fs.writeFileSync(arquivo, "x")
  return { arquivo }
})
"#,
        );
        let r = gerar_arquivo(outro.path(), &json!({ "acao": "report" }), PRAZO).await;
        assert!(r.is_ok(), "{r:?}");
    }

    #[tokio::test]
    async fn enviar_arquivo_com_os_cabecalhos_do_node() {
        let t = tempfile::tempdir().unwrap();
        let arquivo = t.path().join("Equipe de teste.pptx");
        let bytes = b"PK\x03\x04 conteudo qualquer \xff\x00".to_vec();
        std::fs::write(&arquivo, &bytes).unwrap();

        let r = enviar_arquivo(&arquivo, TIPO_PPTX, false, true)
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::OK);
        let h = r.headers();
        assert_eq!(
            h[header::CONTENT_DISPOSITION],
            "attachment; filename*=UTF-8''Equipe%20de%20teste.pptx"
        );
        assert_eq!(h[header::CACHE_CONTROL], "no-store");
        assert_eq!(h[header::CONTENT_TYPE], TIPO_PPTX);
        assert_eq!(h[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        // só o nome: o caminho inteiro mostraria a pasta do servidor a quem está logado
        assert_eq!(h["x-arquivo"], "Equipe%20de%20teste.pptx");
        let corpo = axum::body::to_bytes(r.into_body(), usize::MAX)
            .await
            .unwrap();
        assert_eq!(corpo.as_ref(), bytes.as_slice());

        let r = enviar_arquivo(&arquivo, TIPO_PPTX, false, false)
            .await
            .unwrap();
        assert!(r.headers().get("x-arquivo").is_none());

        let png = t.path().join("slide1.png");
        std::fs::write(&png, b"png").unwrap();
        let r = enviar_arquivo(&png, "image/png", true, false)
            .await
            .unwrap();
        assert_eq!(
            r.headers()[header::CONTENT_DISPOSITION],
            "inline; filename*=UTF-8''slide1.png"
        );
        assert_eq!(r.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(r.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");

        // arquivo que sumiu é erro de E/S, para a rota decidir o status
        assert!(
            enviar_arquivo(&t.path().join("sumiu.pptx"), TIPO_PPTX, false, false)
                .await
                .is_err()
        );
    }

    #[test]
    fn prazos_do_ruling() {
        assert_eq!(PRAZO_GERAR, Duration::from_secs(180));
        assert_eq!(PRAZO_PREVIA, Duration::from_secs(420));
        assert_eq!(PRAZO_PAGINA, Duration::from_secs(30));
    }

    #[tokio::test]
    async fn ajudante_real_recusa_acao_desconhecida() {
        // o relatorios.mjs de verdade: sobe sem importar gerador nenhum (cada ação importa o seu quando roda)
        let pasta = Path::new(env!("CARGO_MANIFEST_DIR")).join("ajudante");
        let f = gerar_arquivo(&pasta, &json!({ "acao": "x" }), PRAZO)
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "ação desconhecida: x");
    }
}
