//! Anexos fora do JSON do registro, como o `criarAnexos` de server/anexos-fel.mjs: cada [`Pasta`] é uma pasta em
//! `<CENTRAL_DADOS>` com a regra do id (as páginas de orientação, as APPs e os estudos da Gestão FEL). Nome limpo
//! pelo `nomeArquivoProjeto`, nada sobrescrito (vira "nome (2).pdf") e remover move para
//! `_lixeira/<pasta>/<id>/<carimbo> <nome>`.
//!
//! Os anexos das Orientações (`orientacoes-anexos/<ori_cracha|ori_visita>/<nome>`) saem também sem login na página
//! pública, por isso ali o nome tem de ser exatamente um nome limpo de extensão pública ([`caminho_publico`]).

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use axum::body::Body;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use chrono::{DateTime, Utc};
use regex::Regex;
use serde_json::{json, Value};

use super::espaco_js;
use crate::arquivos::Arquivos;
use crate::banco::iso;
use crate::js;

/// Uma pasta de anexos (`criarAnexos(dados, { nome, reId, invalido })`): o nome dela em `<CENTRAL_DADOS>`, a regra
/// do id do registro e a mensagem quando o id não segue a regra.
pub struct Pasta {
    pub pasta: &'static str,
    pub id: Regex,
    pub erro_id: &'static str,
}

fn pasta(pasta: &'static str, id: &str, erro_id: &'static str) -> Pasta {
    Pasta {
        pasta,
        id: Regex::new(id).expect("regex"),
        erro_id,
    }
}

/// `criarAnexosOrientacao`: as páginas de orientação (crachá e visita).
pub static ORIENTACOES: LazyLock<Pasta> = LazyLock::new(|| {
    pasta(
        "orientacoes-anexos",
        "^ori_(cracha|visita)$",
        "Página inválida.",
    )
});
/// `criarAnexosApp`: a evidência das APPs.
pub static APPS: LazyLock<Pasta> =
    LazyLock::new(|| pasta("apps-anexos", "^app_[a-z0-9]+$", "APP inválida."));
/// `criarAnexosFel`: propostas e apresentações dos estudos da Gestão FEL.
pub static FEL: LazyLock<Pasta> =
    LazyLock::new(|| pasta("gestaofel-anexos", r"^fel_f\d+$", "Estudo inválido."));

impl Pasta {
    /// O `pasta(id)` do Node: a pasta do registro, ou a mensagem se o id não segue a regra.
    fn rel(&self, id: &str) -> Result<String, String> {
        if !self.id.is_match(id) {
            return Err(self.erro_id.to_string()); // texto
        }
        Ok(format!("{}/{id}", self.pasta)) // texto
    }
}

/// O que pode ser anexo de página pública: documento e imagem. HTML, SVG e afins nunca (rodariam no domínio da Central).
pub const EXT_ANEXO_PUBLICO: [&str; 8] = [
    ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".xlsx", ".docx", ".pptx",
];
const EXT_INLINE: [&str; 5] = [".pdf", ".png", ".jpg", ".jpeg", ".webp"];
/// Programas e scripts nunca entram (`PROIBIDAS` de server/arquivos-projeto.mjs).
const PROIBIDAS: [&str; 16] = [
    ".exe", ".bat", ".cmd", ".com", ".msi", ".ps1", ".vbs", ".js", ".jse", ".wsf", ".scr", ".lnk",
    ".url", ".reg", ".hta", ".dll",
];
/// `LIMITE_ARQUIVO` de server/arquivos-projeto.mjs.
pub(crate) const LIMITE_ARQUIVO: usize = 25 * 1024 * 1024;

/// O `TIPOS` de server/rotas/http.mjs, para as extensões de anexo.
fn tipo(ext: &str) -> &'static str {
    match ext {
        ".pdf" => "application/pdf",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".webp" => "image/webp",
        ".xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

/// `path.extname` do Node (posix) para um nome sem barra, no mesmo algoritmo: do último ponto em diante, a não ser
/// que o nome comece por ele (".pdf" não tem extensão) ou seja só pontos ("..").
pub fn extensao(nome: &str) -> &str {
    let b = nome.as_bytes();
    let (mut ponto, mut fim, mut antes) = (None::<usize>, None::<usize>, 0i8);
    for i in (0..b.len()).rev() {
        if fim.is_none() {
            fim = Some(i + 1);
        }
        if b[i] == b'.' {
            if ponto.is_none() {
                ponto = Some(i);
            } else if antes != 1 {
                antes = 1;
            }
        } else if ponto.is_some() {
            antes = -1;
        }
    }
    match (ponto, fim) {
        (Some(p), Some(f)) if antes != 0 && !(antes == 1 && p == f - 1 && p == 1) => &nome[p..f],
        _ => "",
    }
}

/// `path.basename` do Node (posix): o último pedaço depois de `/`, sem as barras do fim.
pub fn nome_base(p: &str) -> &str {
    let p = p.trim_end_matches('/');
    p.rsplit('/').next().unwrap_or("")
}

/// `nomeArquivoProjeto` de server/arquivos-projeto.mjs: só o nome (sem pasta), sem caracteres proibidos no Windows,
/// até 120 letras; programa ou script é recusado com a mensagem do Node.
pub fn nome_arquivo_projeto(original: &str) -> Result<String, String> {
    let barras = original.replace('\\', "/");
    let so = nome_base(&barras);
    let ext_original = extensao(so);
    let ext = ext_original.to_lowercase();
    if PROIBIDAS.contains(&ext.as_str()) {
        return Err(format!("Arquivo {ext} não é aceito (programa ou script)."));
        // texto
    }
    let sem_ext = if !ext_original.is_empty() && so.len() > ext_original.len() {
        &so[..so.len() - ext_original.len()]
    } else {
        so
    };
    // .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-")
    let mut trocado = String::with_capacity(sem_ext.len());
    let mut em_proibido = false;
    for c in sem_ext.chars() {
        let proibido =
            matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) < 0x20;
        if proibido {
            if !em_proibido {
                trocado.push('-');
            }
        } else {
            trocado.push(c);
        }
        em_proibido = proibido;
    }
    // .replace(/\s+/g, " ")
    let mut juntado = String::with_capacity(trocado.len());
    let mut em_espaco = false;
    for c in trocado.chars() {
        let e = js::espaco(c);
        if e {
            if !em_espaco {
                juntado.push(' ');
            }
        } else {
            juntado.push(c);
        }
        em_espaco = e;
    }
    // .replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 120)
    let ponta = |c: char| c == '.' || js::espaco(c);
    let base = js::fatiar(juntado.trim_matches(ponta), 120);
    if base.is_empty() {
        return Err("Nome de arquivo inválido.".into());
    }
    let ext_limpa: String = ext
        .chars()
        .filter(|c| *c == '.' || *c == '-' || *c == '_' || c.is_ascii_alphanumeric())
        .collect();
    Ok(format!("{base}{ext_limpa}")) // texto
}

/// `nomeArquivoProjeto(nome) === nome` (server/arquivos-projeto.mjs) para um nome de extensão permitida: o nome
/// já sai igual da limpeza. A limpeza tira a pasta (`/` e `\`), troca `<>:"/\|?*` e controles por "-", junta
/// espaços, apara espaço e ponto nas pontas, corta em 120 unidades UTF-16 e põe a extensão em minúsculas.
fn nome_limpo(nome: &str) -> bool {
    if nome.contains(['/', '\\']) {
        return false;
    }
    let ext = extensao(nome);
    let base = &nome[..nome.len() - ext.len()];
    let proibido =
        |c: char| matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') || (c as u32) < 0x20;
    let espaco_estranho = |c: char| espaco_js(c) && c != ' ';
    !base.is_empty()
        && !base.contains(proibido)
        && !base.contains(espaco_estranho)
        && !base.contains("  ")
        && !base.starts_with([' ', '.'])
        && !base.ends_with([' ', '.'])
        && base.encode_utf16().count() <= 120
        && ext
            .chars()
            .all(|c| c == '.' || c == '-' || c == '_' || c.is_ascii_alphanumeric())
        && ext == ext.to_lowercase()
}

/// Caminho do anexo `nome` da página de orientação `id`, ou None se o nome não pode ser anexo público (extensão fora
/// da lista ou nome que não é exatamente um nome limpo). O arquivo pode não existir.
pub fn caminho_publico(dados: &Path, id: &str, nome: &str) -> Option<PathBuf> {
    let ext = extensao(nome).to_lowercase();
    if !EXT_ANEXO_PUBLICO.contains(&ext.as_str()) || !nome_limpo(nome) {
        return None;
    }
    Some(dados.join(ORIENTACOES.pasta).join(id).join(nome))
}

/// `caminho(id, nome)`: o nome tem de ser exatamente um nome limpo (sem pasta, sem ".."), conferido antes do id,
/// nesta ordem como no Node. O erro é a mensagem que o Node lança. O arquivo pode não existir.
pub fn caminho(arquivos: &Arquivos, p: &Pasta, id: &str, nome: &str) -> Result<PathBuf, String> {
    let limpo = nome_arquivo_projeto(nome)?;
    if limpo != nome {
        return Err("Anexo inválido.".into());
    }
    let rel = p.rel(id)?;
    arquivos
        .caminho(&format!("{rel}/{nome}")) // texto
        .map_err(|e| e.to_string()) // texto
}

/// `encodeURIComponent` do JavaScript: só letras, números e `-_.!~*'()` ficam; o resto vira %XX do UTF-8.
pub fn encode_uri_component(s: &str) -> String {
    let mut saida = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            saida.push(b as char);
        } else {
            saida.push_str(&format!("%{b:02X}")); // texto
        }
    }
    saida
}

/// O 200 de `enviarAnexo` (server/rotas/orientacoes.mjs): mesmos cabeçalhos, PDF e imagem abrem no navegador e o
/// resto baixa. `nome` já passou por [`caminho`].
pub fn resposta(nome: &str, conteudo: Vec<u8>) -> Response {
    let ext = extensao(nome).to_lowercase();
    let modo = if EXT_INLINE.contains(&ext.as_str()) {
        "inline"
    } else {
        "attachment"
    };
    let disposicao = format!("{modo}; filename*=UTF-8''{}", encode_uri_component(nome)); // texto
    let mut r = Response::new(Body::from(conteudo));
    *r.status_mut() = StatusCode::OK;
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(tipo(&ext)));
    if let Ok(v) = HeaderValue::from_str(&disposicao) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=300"),
    );
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        ),
    );
    r
}

/// As páginas que têm anexos (`^ori_(cracha|visita)$`).
pub fn pagina_com_anexos(id: &str) -> bool {
    id == "ori_cracha" || id == "ori_visita"
}

/// `listar`: os arquivos da pasta do registro em ordem do `localeCompare(_, "pt-BR")`, com tamanho e data. Id fora
/// da regra é a mensagem do Node; pasta que não existe é lista vazia; o que não abre fica de fora.
pub fn listar(arquivos: &Arquivos, p: &Pasta, id: &str) -> Result<Vec<Value>, String> {
    let rel = p.rel(id)?;
    let Ok(dir) = arquivos.caminho(&rel) else {
        return Ok(Vec::new());
    };
    let mut nomes: Vec<String> = std::fs::read_dir(&dir)
        .map(|d| {
            d.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    nomes.sort_by(|a, b| js::comparar_pt(a, b));
    Ok(nomes
        .into_iter()
        .filter_map(|nome| {
            let st = std::fs::metadata(dir.join(&nome)).ok()?;
            if !st.is_file() {
                return None;
            }
            let quando: DateTime<Utc> = st.modified().ok()?.into();
            Some(json!({ "nome": nome, "tamanho": st.len(), "modificadoEm": iso(quando) }))
        })
        .collect())
}

/// `salvar` (o `salvarArquivoProjeto` na pasta do registro): grava sem nunca sobrescrever e devolve o nome que
/// ficou. O erro é a mensagem que o Node responde (o id fora da regra antes de tudo).
pub fn salvar(
    arquivos: &Arquivos,
    p: &Pasta,
    id: &str,
    nome: &str,
    base64: &str,
) -> Result<String, String> {
    let rel = p.rel(id)?;
    let feito = arquivos.com_trava(&rel, || -> Result<String, String> {
        let dir = arquivos.caminho(&rel).map_err(|e| e.to_string())?; // texto
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?; // texto
        let dados = js::base64_do_node(base64);
        if dados.is_empty() {
            return Err("Arquivo vazio.".into());
        }
        if dados.len() > LIMITE_ARQUIVO {
            return Err("Arquivo maior que 25 MB: copie direto pelo OneDrive.".into());
        }
        let limpo = nome_arquivo_projeto(nome)?;
        let ext = extensao(&limpo);
        let base = if !ext.is_empty() && limpo.len() > ext.len() {
            &limpo[..limpo.len() - ext.len()]
        } else {
            limpo.as_str()
        };
        for i in 1..100 {
            let candidato = if i == 1 {
                limpo.clone()
            } else {
                format!("{base} ({i}){ext}") // texto
            };
            let alvo = arquivos
                .caminho(&format!("{rel}/{candidato}")) // texto
                .map_err(|e| e.to_string())?; // texto
                                              // flag "wx" do Node: falha se já existe (nunca sobrescreve)
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&alvo)
            {
                Ok(mut f) => {
                    f.write_all(&dados).map_err(|e| e.to_string())?; // texto
                    return Ok(candidato);
                }
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.to_string()), // texto
            }
        }
        Err("Muitos arquivos com esse nome na pasta.".into())
    });
    feito.map_err(|e| e.to_string())? // texto
}

/// Por que o `remover` falhou: o arquivo não existe (o ENOENT do Node, com a mensagem dele: as Orientações e as APPs
/// respondem 404, a Gestão FEL 400 com ela) ou outra coisa (400 com a mensagem).
#[derive(Debug, PartialEq, Eq)]
pub enum FalhaRemover {
    NaoExiste(String),
    Mensagem(String),
}

/// `remover`: o nome tem de ser exatamente um nome limpo (e o id seguir a regra); o arquivo vai para a lixeira com
/// o carimbo da hora.
pub fn remover(
    arquivos: &Arquivos,
    p: &Pasta,
    id: &str,
    nome: &str,
    agora: DateTime<Utc>,
) -> Result<(), FalhaRemover> {
    let msg = |e: io::Error| FalhaRemover::Mensagem(e.to_string()); // texto
    let limpo = nome_arquivo_projeto(nome).map_err(FalhaRemover::Mensagem)?;
    if limpo != nome {
        return Err(FalhaRemover::Mensagem("Anexo inválido.".into()));
    }
    let rel = p.rel(id).map_err(FalhaRemover::Mensagem)?;
    // a mesma trava do `salvar`: não leva para a lixeira um arquivo que ainda está sendo escrito
    arquivos
        .com_trava(&rel, || {
            let origem = arquivos.caminho(&format!("{rel}/{nome}")).map_err(msg)?; // texto
            let lixeira = arquivos.caminho(&format!("_lixeira/{rel}")).map_err(msg)?; // texto
            std::fs::create_dir_all(&lixeira).map_err(msg)?;
            let carimbo = iso(agora).replace([':', '.'], "-");
            let destino = lixeira.join(format!("{carimbo} {nome}")); // texto
            match std::fs::rename(&origem, &destino) {
                Ok(()) => Ok(()),
                // a mensagem do Node com os caminhos relativos à pasta de dados: o absoluto mostraria a pasta do
                // servidor a quem está logado
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    Err(FalhaRemover::NaoExiste(format!(
                        // texto
                        "ENOENT: no such file or directory, rename '{rel}/{nome}' -> '_lixeira/{rel}/{carimbo} {nome}'"
                    )))
                }
                Err(e) => Err(msg(e)),
            }
        })
        .map_err(msg)?
}

#[cfg(test)]
mod testes {
    use super::*;

    /// As Orientações, como as rotas delas passam.
    static O: &LazyLock<Pasta> = &ORIENTACOES;

    #[test]
    fn so_nome_limpo_de_extensao_permitida() {
        let d = Path::new("/dados");
        assert_eq!(
            caminho_publico(d, "ori_cracha", "guia.pdf"),
            Some(PathBuf::from(
                "/dados/orientacoes-anexos/ori_cracha/guia.pdf"
            ))
        );
        for ok in ["não é.pdf", "a.b.png", "foto (1).jpeg", "x-y_z.docx"] {
            assert!(caminho_publico(d, "ori_cracha", ok).is_some(), "{ok}");
        }
        for ruim in [
            "pagina.html",
            "guia.svg",
            "GUIA.PDF",
            "guia.Pdf",
            ".pdf",
            "..pdf",
            "../guia.pdf",
            "..\\guia.pdf",
            "a/b.pdf",
            " guia.pdf",
            "guia .pdf",
            ".guia.pdf",
            "guia..pdf",
            "a  b.pdf",
            "a\tb.pdf",
            "a\u{a0}b.pdf",
            "a\0.pdf",
            "guia.pdf\0",
            "a:b.pdf",
            "a?b.pdf",
            "guia",
        ] {
            assert!(caminho_publico(d, "ori_cracha", ruim).is_none(), "{ruim:?}");
        }
        let longo = format!("{}.pdf", "a".repeat(120));
        assert!(caminho_publico(d, "ori_cracha", &longo).is_some());
        let longo = format!("{}.pdf", "a".repeat(121));
        assert!(caminho_publico(d, "ori_cracha", &longo).is_none());
    }

    #[test]
    fn encode_uri_component_como_o_js() {
        assert_eq!(encode_uri_component("guia.pdf"), "guia.pdf");
        assert_eq!(encode_uri_component("não é.pdf"), "n%C3%A3o%20%C3%A9.pdf");
        assert_eq!(
            encode_uri_component("a!~*'()-_ #%&+,;=@[]"),
            "a!~*'()-_%20%23%25%26%2B%2C%3B%3D%40%5B%5D"
        );
        assert_eq!(encode_uri_component("😀"), "%F0%9F%98%80");
    }

    #[test]
    fn extensao_como_o_path_extname() {
        // pares conferidos com path.posix.extname no Node 24
        for (nome, ext) in [
            ("..", ""),
            ("...", "."),
            ("a.", "."),
            (".a", ""),
            (".a.b", ".b"),
            ("..a", ".a"),
            ("a..b", ".b"),
            ("...pdf", ".pdf"),
            (".pdf", ""),
            ("", ""),
            (".", ""),
            ("a.PDF", ".PDF"),
            ("guia.pdf", ".pdf"),
            ("sem", ""),
        ] {
            assert_eq!(extensao(nome), ext, "{nome:?}");
        }
    }

    #[test]
    fn nome_arquivo_projeto_como_o_node() {
        // saídas conferidas com nomeArquivoProjeto de server/arquivos-projeto.mjs
        let ok = |o: &str| nome_arquivo_projeto(o).unwrap();
        assert_eq!(ok("Guia de Teste.pdf"), "Guia de Teste.pdf");
        assert_eq!(ok("pasta/Outro Guia.pdf"), "Outro Guia.pdf");
        // unidade montada aqui (a varredura do repositório barra caminho de unidade escrito no arquivo)
        assert_eq!(ok(&format!("{}:\\x\\y\\Foto.PNG", 'c')), "Foto.png");
        assert_eq!(ok("a<>b:c.pdf"), "a-b-c.pdf");
        assert_eq!(ok("  a \t b  .pdf"), "a - b.pdf");
        assert_eq!(ok("a   b.pdf"), "a b.pdf");
        assert_eq!(ok("..x...pdf"), "x.pdf");
        assert_eq!(ok("x.p$df"), "x.pdf");
        assert_eq!(ok("pasta/"), "pasta");
        assert_eq!(
            ok(&format!("{}.pdf", "a".repeat(130))),
            format!("{}.pdf", "a".repeat(120))
        );
        assert_eq!(
            nome_arquivo_projeto("programa.EXE"),
            Err("Arquivo .exe não é aceito (programa ou script).".into())
        );
        for vazio in ["", "...pdf", "   .pdf", "/"] {
            assert_eq!(
                nome_arquivo_projeto(vazio),
                Err("Nome de arquivo inválido.".into()),
                "{vazio:?}"
            );
        }
    }

    #[test]
    fn salvar_listar_e_remover() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        assert!(listar(&a, O, "ori_cracha").unwrap().is_empty());
        let pdf = "JVBERi0xLjQ="; // "%PDF-1.4"
        assert_eq!(
            salvar(&a, O, "ori_cracha", "Guia.pdf", pdf).unwrap(),
            "Guia.pdf"
        );
        assert_eq!(
            salvar(&a, O, "ori_cracha", "Guia.pdf", pdf).unwrap(),
            "Guia (2).pdf"
        );
        assert_eq!(
            salvar(&a, O, "ori_cracha", "x/Outro.pdf", pdf).unwrap(),
            "Outro.pdf"
        );
        assert_eq!(
            salvar(&a, O, "ori_cracha", "vazio.pdf", ""),
            Err("Arquivo vazio.".into())
        );
        assert_eq!(
            salvar(&a, O, "ori_cracha", "...pdf", pdf),
            Err("Nome de arquivo inválido.".into())
        );
        let lista = listar(&a, O, "ori_cracha").unwrap();
        let nomes: Vec<&str> = lista.iter().map(|v| v["nome"].as_str().unwrap()).collect();
        assert_eq!(nomes, ["Guia (2).pdf", "Guia.pdf", "Outro.pdf"]);
        assert_eq!(lista[0]["tamanho"], 8);
        assert!(lista[0]["modificadoEm"].as_str().unwrap().ends_with('Z'));
        assert_eq!(
            std::fs::read(t.path().join("orientacoes-anexos/ori_cracha/Guia.pdf")).unwrap(),
            b"%PDF-1.4"
        );

        let agora: DateTime<Utc> = "2026-12-12T10:20:30.456Z".parse().unwrap();
        remover(&a, O, "ori_cracha", "Guia (2).pdf", agora).unwrap();
        assert!(t
            .path()
            .join("_lixeira/orientacoes-anexos/ori_cracha/2026-12-12T10-20-30-456Z Guia (2).pdf")
            .is_file());
        assert!(matches!(
            remover(&a, O, "ori_cracha", "Guia (2).pdf", agora),
            Err(FalhaRemover::NaoExiste(_))
        ));
        assert_eq!(
            remover(&a, O, "ori_cracha", "../ori_visita/foto.png", agora),
            Err(FalhaRemover::Mensagem("Anexo inválido.".into()))
        );
        assert_eq!(
            remover(&a, O, "ori_cracha", "x.exe", agora),
            Err(FalhaRemover::Mensagem(
                "Arquivo .exe não é aceito (programa ou script).".into()
            ))
        );
        // nome limpo de tipo que não é anexo público também pode ser removido (só não existe)
        assert!(matches!(
            remover(&a, O, "ori_cracha", "nota.txt", agora),
            Err(FalhaRemover::NaoExiste(_))
        ));
    }

    #[test]
    fn remover_espera_o_envio_da_mesma_pasta() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        salvar(&a, O, "ori_cracha", "Guia.pdf", "JVBERi0xLjQ=").unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let a2 = a.clone();
        // um envio segura a trava da pasta; o remover tem de esperar por ele
        a.com_trava("orientacoes-anexos/ori_cracha", || {
            std::thread::spawn(move || {
                let agora: DateTime<Utc> = "2026-12-12T10:20:30.456Z".parse().unwrap();
                tx.send(remover(&a2, O, "ori_cracha", "Guia.pdf", agora))
                    .unwrap();
            });
            assert!(rx
                .recv_timeout(std::time::Duration::from_millis(300))
                .is_err());
        })
        .unwrap();
        assert_eq!(
            rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap(),
            Ok(())
        );
    }

    #[test]
    fn orientacoes_sem_regressao() {
        // a pasta e a regra de antes; o id fora da regra nunca chegava aqui (a rota confere antes)
        assert_eq!(ORIENTACOES.pasta, "orientacoes-anexos");
        assert!(ORIENTACOES.id.is_match("ori_visita") && !ORIENTACOES.id.is_match("ori_x"));
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        assert_eq!(
            salvar(&a, O, "ori_x", "Guia.pdf", "JVBERi0xLjQ="),
            Err("Página inválida.".into())
        );
        assert_eq!(listar(&a, O, "ori_x"), Err("Página inválida.".into()));
    }

    #[test]
    fn pastas_das_apps_e_da_fel() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        assert_eq!(
            salvar(&a, &APPS, "app_x1", "pasta/ev.txt", "eA==").unwrap(),
            "ev.txt"
        );
        assert!(t.path().join("apps-anexos/app_x1/ev.txt").is_file());
        assert_eq!(
            salvar(&a, &APPS, "App_X", "ev.txt", "eA=="),
            Err("APP inválida.".into())
        );
        assert_eq!(
            salvar(&a, &FEL, "fel_f12", "p.pdf", "eA==").unwrap(),
            "p.pdf"
        );
        assert_eq!(listar(&a, &FEL, "fel_fx"), Err("Estudo inválido.".into()));
        // caminho: o nome antes do id, como o Node
        assert_eq!(
            caminho(&a, &FEL, "xx", "a/b.pdf"),
            Err("Anexo inválido.".into())
        );
        assert_eq!(
            caminho(&a, &FEL, "xx", "b.pdf"),
            Err("Estudo inválido.".into())
        );
        assert_eq!(
            caminho(&a, &FEL, "fel_f12", "p.pdf"),
            Ok(t.path().join("gestaofel-anexos/fel_f12/p.pdf"))
        );
        let agora: DateTime<Utc> = "2026-12-12T10:20:30.456Z".parse().unwrap();
        let Err(FalhaRemover::NaoExiste(m)) = remover(&a, &FEL, "fel_f12", "q.pdf", agora) else {
            panic!("tinha de faltar");
        };
        assert!(
            m.starts_with("ENOENT: no such file or directory, rename '"),
            "{m}"
        );
        // só os nomes relativos: o caminho absoluto mostraria a pasta do servidor
        assert!(!m.contains(&*t.path().to_string_lossy()), "{m}");
        assert!(m.contains("'gestaofel-anexos/fel_f12/q.pdf'"), "{m}");
        assert_eq!(
            remover(&a, &FEL, "xx", "q.pdf", agora),
            Err(FalhaRemover::Mensagem("Estudo inválido.".into()))
        );
    }
}
