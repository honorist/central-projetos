//! O único ponto que escreve JSON para fora (resposta, disco, banco, ajudante): números iguais aos do JS.
//! O `serde_json` escreve `1e21` como `1e21` e `1e-7` como `1e-7`, o JS escreve `1e+21` e `1e-7`; e um `u64` acima de
//! 2^53 o JS já perdeu na leitura. Por isso nada chama `serde_json::to_string` nem `Value::to_string()` direto
//! (o clippy.toml barra as funções; o teste `ninguem_usa_value_to_string` barra o `Display` do `Value`).

use std::io::{self, Write};

use serde::Serialize;
use serde_json::ser::{CompactFormatter, Formatter, PrettyFormatter, Serializer};
use serde_json::{Number, Value};

/// Maior inteiro que o `f64` guarda sem perder (2^53).
const LIMITE_SEGURO: u128 = 9_007_199_254_740_992;

/// Delega tudo ao formatador `F` (compacto ou com recuo), menos os números, que saem como o `JSON.stringify`.
pub struct FormatoJs<F: Formatter> {
    base: F,
}

impl<F: Formatter> FormatoJs<F> {
    pub fn novo(base: F) -> Self {
        Self { base }
    }
}

/// Escreve o `f64` como `String(n)` do JS (`ryu-js` já escreve `-0` como `0`), sem alocar.
fn escrever_f64<W: ?Sized + Write>(w: &mut W, f: f64) -> io::Result<()> {
    w.write_all(ryu_js::Buffer::new().format(f).as_bytes())
}

fn grande(v: u128) -> bool {
    v > LIMITE_SEGURO
}

impl<F: Formatter> Formatter for FormatoJs<F> {
    fn write_f64<W: ?Sized + Write>(&mut self, w: &mut W, v: f64) -> io::Result<()> {
        escrever_f64(w, v)
    }
    fn write_f32<W: ?Sized + Write>(&mut self, w: &mut W, v: f32) -> io::Result<()> {
        w.write_all(ryu_js::Buffer::new().format(v).as_bytes())
    }
    fn write_i64<W: ?Sized + Write>(&mut self, w: &mut W, v: i64) -> io::Result<()> {
        if grande(u128::from(v.unsigned_abs())) {
            escrever_f64(w, v as f64)
        } else {
            self.base.write_i64(w, v)
        }
    }
    fn write_u64<W: ?Sized + Write>(&mut self, w: &mut W, v: u64) -> io::Result<()> {
        if grande(u128::from(v)) {
            escrever_f64(w, v as f64)
        } else {
            self.base.write_u64(w, v)
        }
    }
    fn write_i128<W: ?Sized + Write>(&mut self, w: &mut W, v: i128) -> io::Result<()> {
        if grande(v.unsigned_abs()) {
            escrever_f64(w, v as f64)
        } else {
            self.base.write_i128(w, v)
        }
    }
    fn write_u128<W: ?Sized + Write>(&mut self, w: &mut W, v: u128) -> io::Result<()> {
        if grande(v) {
            escrever_f64(w, v as f64)
        } else {
            self.base.write_u128(w, v)
        }
    }

    fn begin_array<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.begin_array(w)
    }
    fn end_array<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.end_array(w)
    }
    fn begin_array_value<W: ?Sized + Write>(
        &mut self,
        w: &mut W,
        primeiro: bool,
    ) -> io::Result<()> {
        self.base.begin_array_value(w, primeiro)
    }
    fn end_array_value<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.end_array_value(w)
    }
    fn begin_object<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.begin_object(w)
    }
    fn end_object<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.end_object(w)
    }
    fn begin_object_key<W: ?Sized + Write>(&mut self, w: &mut W, primeiro: bool) -> io::Result<()> {
        self.base.begin_object_key(w, primeiro)
    }
    fn end_object_key<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.end_object_key(w)
    }
    fn begin_object_value<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.begin_object_value(w)
    }
    fn end_object_value<W: ?Sized + Write>(&mut self, w: &mut W) -> io::Result<()> {
        self.base.end_object_value(w)
    }
}

fn escrever<T: Serialize + ?Sized, F: Formatter>(v: &T, formato: F) -> String {
    let mut saida = Vec::new();
    let mut ser = Serializer::with_formatter(&mut saida, FormatoJs::novo(formato));
    // Value sempre serializa (chaves já são texto)
    let _ = v.serialize(&mut ser);
    // o serializador só escreve UTF-8 válido
    String::from_utf8(saida).expect("JSON é UTF-8")
}

/// `JSON.stringify(v)`.
pub fn texto(v: &Value) -> String {
    escrever(v, CompactFormatter)
}

/// `JSON.stringify(v, null, n)`, com o recuo dado (`b"  "` para 2).
pub fn recuado(v: &Value, recuo: &[u8]) -> String {
    escrever(v, PrettyFormatter::with_indent(recuo))
}

/// `String(n)` do JS para um número do JSON.
pub fn numero(n: &Number) -> String {
    escrever(n, CompactFormatter)
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;
    use std::process::Command;

    /// A lista da etapa 5, na ordem; os números vêm do JSON textual para o `u64` e o `-0.0` entrarem como são.
    fn lista() -> Value {
        vec![
            json!(1e21),
            json!(1e16),
            json!(1.5e-6),
            json!(1e-7),
            json!(-0.0),
            json!(9007199254740993.5),
            json!(5e-324),
            json!(9_007_199_254_740_993_u64),
            json!(123.45678901234567),
        ]
        .into()
    }

    const ESPERADO: [&str; 9] = [
        "1e+21",
        "10000000000000000",
        "0.0000015",
        "1e-7",
        "0",
        "9007199254740994",
        "5e-324",
        "9007199254740992",
        "123.45678901234567",
    ];

    /// Roda o node (no contêiner do cargo ele existe; sem ele o teste confere só o texto fixo).
    fn node(js: &str) -> Option<String> {
        let r = Command::new("node").args(["-e", js]).output().ok()?;
        r.status
            .success()
            .then(|| String::from_utf8_lossy(&r.stdout).trim_end().to_owned())
    }

    /// Os mesmos números, escritos em JS (o u64 como BigInt convertido, que é o que o JSON.parse faz).
    const LISTA_JS: &str = "[1e21,1e16,1.5e-6,1e-7,-0,9007199254740993.5,5e-324,Number(9007199254740993n),123.45678901234567]";

    #[test]
    fn numeros_iguais_ao_node() {
        let esperado = format!("[{}]", ESPERADO.join(","));
        assert_eq!(texto(&lista()), esperado);
        if let Some(n) = node(&format!("console.log(JSON.stringify({LISTA_JS}))")) {
            assert_eq!(n, esperado);
        }
    }

    #[test]
    fn recuado_igual_ao_node() {
        let mut o = serde_json::Map::new();
        for (i, v) in lista().as_array().unwrap().iter().enumerate() {
            o.insert(format!("n{i}"), v.clone());
        }
        o.insert("lista".into(), lista());
        let v = Value::Object(o);
        let rust = recuado(&v, b"  ");
        assert!(rust.contains("\"n0\": 1e+21,\n"));
        assert!(rust.contains("\"n7\": 9007199254740992,\n"));
        let js = format!(
            "const l={LISTA_JS};const o={{}};l.forEach((x,i)=>o['n'+i]=x);o.lista=l;process.stdout.write(JSON.stringify(o,null,2))"
        );
        if let Some(n) = node(&js) {
            assert_eq!(n, rust);
        }
    }

    #[test]
    fn numero_texto_igual_ao_string_do_js() {
        let l = lista();
        let rust: Vec<String> = l
            .as_array()
            .unwrap()
            .iter()
            .map(|v| numero(v.as_number().unwrap()))
            .collect();
        assert_eq!(rust, ESPERADO);
        if let Some(n) = node(&format!("console.log({LISTA_JS}.map(String).join('|'))")) {
            assert_eq!(n, rust.join("|"));
        }
    }

    #[test]
    fn inteiros_comuns_nao_mudam() {
        let v = json!({ "a": 1, "b": -42, "c": 9_007_199_254_740_992_u64, "d": 2500.5, "e": [] });
        assert_eq!(
            texto(&v),
            r#"{"a":1,"b":-42,"c":9007199254740992,"d":2500.5,"e":[]}"#
        );
    }

    /// Guarda mecânica, sem depender de nome de variável: em todo arquivo que usa `Value`, cada `.to_string()` e cada
    /// `format!`/`write!` com `{}` ou `{nome}` fora do módulo de testes precisa terminar com `// texto` (na mesma linha ou na seguinte), declarando
    /// que o argumento NÃO é um `Value` (o `Display` do `Value` escreve número do jeito do Rust, não do JS). Quem
    /// precisa de JSON usa `json_js::texto`. O clippy não pega isso.
    #[test]
    fn ninguem_usa_display_de_value() {
        let mut achados = Vec::new();
        varrer(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut achados,
        );
        assert!(
            achados.is_empty(),
            "faltou `// texto` (ou use json_js::texto se for Value): {achados:#?}"
        );
    }

    /// Onde começa o código que só existe em teste (a guarda para ali).
    /// Só o bloco `#[cfg(test)] mod x {` conta; a declaração `#[cfg(test)] mod testes;` não para a varredura do resto.
    fn fim_do_codigo(linhas: &[&str]) -> usize {
        (0..linhas.len())
            .find(|&i| {
                linhas[i].trim() == "#[cfg(test)]"
                    && linhas.get(i + 1).is_some_and(|n| {
                        let n = n.trim();
                        n.contains("mod ") && n.ends_with('{')
                    })
            })
            .unwrap_or(linhas.len())
    }

    #[test]
    fn guarda_so_para_no_bloco_de_teste() {
        let t = [
            "fn a() {}",
            "#[cfg(test)]",
            "mod testes;",
            "fn b() {}",
            "#[cfg(test)]",
            "mod outros {",
            "}",
        ];
        assert_eq!(fim_do_codigo(&t), 4);
        assert_eq!(fim_do_codigo(&["#[cfg(test)]", "mod testes {"]), 0);
        assert_eq!(
            fim_do_codigo(&["#[cfg(test)]", "pub(crate) mod testes {"]),
            0
        );
        assert_eq!(fim_do_codigo(&["fn a() {}"]), 1);
    }

    fn varrer(dir: std::path::PathBuf, achados: &mut Vec<String>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                varrer(p, achados);
                continue;
            }
            // `testes.rs` é módulo declarado com `#[cfg(test)] mod testes;`: só existe em teste
            if p.extension().is_none_or(|x| x != "rs")
                || p.file_name()
                    .is_some_and(|n| n == "json_js.rs" || n == "testes.rs")
            {
                continue;
            }
            let t = std::fs::read_to_string(&p).unwrap();
            if !t.contains("Value") {
                continue;
            }
            let linhas: Vec<&str> = t.lines().collect();
            let fim = fim_do_codigo(&linhas);
            for (i, l) in linhas.iter().enumerate().take(fim) {
                let c = l.trim_start();
                if c.starts_with("//") {
                    continue;
                }
                let formata = [
                    "format!(",
                    "write!(",
                    "writeln!(",
                    "println!(",
                    "eprintln!(",
                    "panic!(",
                ]
                .iter()
                .any(|m| c.contains(m))
                    && (c.contains('{') || c.ends_with('('))
                    && !c.contains("{{");
                // o rustfmt às vezes passa o comentário para a linha de baixo
                let marcada = l.trim_end().ends_with("// texto")
                    || linhas.get(i + 1).is_some_and(|n| n.trim() == "// texto");
                if (c.contains(".to_string()") || formata) && !marcada {
                    achados.push(format!("{}:{}: {}", p.display(), i + 1, c));
                }
            }
        }
    }
}
