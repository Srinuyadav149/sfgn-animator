//! Tiny zero-dependency HTTP server for local Studio UI preview when WASM isn't built yet.
//!
//! Serves `web/` and `scenes/` statically, and exposes:
//! - `GET  /api/scenes`                          -> JSON array of `.sfgn` filenames in `scenes/`
//! - `POST /api/compile`                         -> compiles raw SFGN body; returns `"gen": <u64>`
//! - `GET  /api/frame?t=<secs>&gen=<u64>`        -> evaluates single `FrameData` JSON (`409` if stale)
//! - `GET  /api/frames?start=N&count=M&fps=F&gen=G` -> batch array of frames (`409` if stale mid-loop)
//! - `GET  /api/cues`                            -> JSON array of scene cue markers
//!
//! Concurrency model:
//! `POST /api/compile` bumps `compile_seq` (`AtomicU64`) immediately before parsing outside
//! the mutex, and `GET /api/frames` clones `Arc<CompiledScene>` and drops the lock before its
//! loop, checking `compile_seq` and `scene_gen` on every frame so old batches abort immediately.

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use anim_core::commands::push_json_str;
use anim_core::intel::{complete_json, definition_json, hover_json, symbols_json};
use anim_core::{CompiledScene, compile_with_loader, cues_to_json, default_registry, errors_to_json};

struct SceneSlot {
    compiled: Option<Arc<CompiledScene>>,
    gen_id: u64,
}

struct AppState {
    slot: Mutex<SceneSlot>,
    local_sources: Mutex<HashMap<String, String>>,
    scene_gen: AtomicU64,
    compile_seq: AtomicU64,
    root: PathBuf,
}

fn main() {
    let addr = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "127.0.0.1:8080".to_string());
    let root = std::env::current_dir().expect("cwd");
    let state = Arc::new(AppState {
        slot: Mutex::new(SceneSlot {
            compiled: None,
            gen_id: 0,
        }),
        local_sources: Mutex::new(HashMap::new()),
        scene_gen: AtomicU64::new(0),
        compile_seq: AtomicU64::new(0),
        root,
    });

    let listener = TcpListener::bind(&addr).expect("bind preview server");
    println!("anim-server listening on http://{addr}");
    for stream in listener.incoming().flatten() {
        let st = Arc::clone(&state);
        std::thread::spawn(move || {
            let _ = handle_conn(stream, &st);
        });
    }
}

fn handle_conn(mut stream: TcpStream, state: &Arc<AppState>) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(8192);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut tmp)?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_bytes(&buf, b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > 64 * 1024 {
            return send_response(&mut stream, "413 Payload Too Large", "text/plain", b"headers too large");
        }
    };

    let header_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = header_str.lines();
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_target = parts.next().unwrap_or("/");

    let mut content_len = 0usize;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse().unwrap_or(0);
            }
        }
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_len && body.len() < 2 * 1024 * 1024 {
        let n = stream.read(&mut tmp)?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&tmp[..n]);
    }
    body.truncate(content_len);

    let (path, query) = raw_target.split_once('?').unwrap_or((raw_target, ""));

    match (method, path) {
        ("GET", "/api/scenes") => {
            let json = list_sfgn_dir_json(&state.root.join("scenes"));
            send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
        }
        ("GET", "/api/libs") => {
            let json = list_sfgn_dir_json(&state.root.join("lib"));
            send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
        }
        ("POST", "/api/sources") => {
            let Some(raw_path) = parse_query_str(query, "path") else {
                return send_response(&mut stream, "400 Bad Request", "application/json", br#"{"ok":false,"error":"missing path"}"#);
            };
            let norm = normalize_rel(&url_decode(raw_path));
            if norm.is_empty() {
                return send_response(&mut stream, "400 Bad Request", "application/json", br#"{"ok":false,"error":"invalid path"}"#);
            }
            let src = String::from_utf8_lossy(&body).into_owned();
            state.local_sources.lock().unwrap().insert(norm, src);
            send_response(&mut stream, "200 OK", "application/json", br#"{"ok":true}"#)
        }
        ("DELETE", "/api/sources") => {
            let mut map = state.local_sources.lock().unwrap();
            if let Some(raw_path) = parse_query_str(query, "path") {
                let norm = normalize_rel(&url_decode(raw_path));
                map.remove(&norm);
            } else {
                map.clear();
            }
            send_response(&mut stream, "200 OK", "application/json", br#"{"ok":true}"#)
        }
        ("POST", "/api/sources/clear") => {
            state.local_sources.lock().unwrap().clear();
            send_response(&mut stream, "200 OK", "application/json", br#"{"ok":true}"#)
        }
        ("POST", "/api/compile") => {
            // Bump compile_seq immediately (lock-free) so any in-flight /api/frames loop
            // for an earlier scene aborts on its next frame without waiting for this compile.
            let my_seq = state.compile_seq.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
            let src = String::from_utf8_lossy(&body);
            let loader = |rel: &str| resolve_source(state, rel);
            let registry = default_registry();
            match compile_with_loader(&src, &registry, Some(&loader)) {
                Ok(scene) => {
                    if state.compile_seq.load(Ordering::Acquire) != my_seq {
                        return send_response(
                            &mut stream,
                            "409 Conflict",
                            "application/json",
                            br#"{"stale":true}"#,
                        );
                    }
                    let raw = scene.metadata().to_ok_json();
                    let arc = Arc::new(scene);
                    let mut slot = state.slot.lock().unwrap();
                    if state.compile_seq.load(Ordering::Acquire) != my_seq {
                        return send_response(
                            &mut stream,
                            "409 Conflict",
                            "application/json",
                            br#"{"stale":true}"#,
                        );
                    }
                    slot.gen_id = slot.gen_id.wrapping_add(1);
                    let active_gen = slot.gen_id;
                    slot.compiled = Some(arc);
                    state.scene_gen.store(active_gen, Ordering::Release);
                    drop(slot);
                    let json = raw.replacen("{\"ok\":true,", &format!("{{\"ok\":true,\"gen\":{active_gen},"), 1);
                    send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
                }
                Err(errs) => {
                    let json = errors_to_json(&errs);
                    send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
                }
            }
        }
        ("GET", "/api/frame") => {
            let t = parse_query_f32(query, "t").unwrap_or(0.0);
            let req_gen = parse_query_u64(query, "gen");
            let start_seq = state.compile_seq.load(Ordering::Acquire);
            let (scene_opt, active_gen) = {
                let slot = state.slot.lock().unwrap();
                (slot.compiled.clone(), slot.gen_id)
            };
            if let Some(g) = req_gen {
                if g != active_gen {
                    return send_response(&mut stream, "409 Conflict", "application/json", br#"{"stale":true}"#);
                }
            }
            match scene_opt {
                Some(scene) => {
                    let json = scene.eval(t).to_json();
                    if state.scene_gen.load(Ordering::Acquire) != active_gen
                        || state.compile_seq.load(Ordering::Acquire) != start_seq
                    {
                        return send_response(&mut stream, "409 Conflict", "application/json", br#"{"stale":true}"#);
                    }
                    send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
                }
                None => send_response(
                    &mut stream,
                    "200 OK",
                    "application/json",
                    br##"{"time":0,"width":1920,"height":1080,"bg":"#0f172a","cmds":[]}"##,
                ),
            }
        }
        ("GET", "/api/frames") => {
            let start = parse_query_f32(query, "start").unwrap_or(0.0).max(0.0) as usize;
            let count = (parse_query_f32(query, "count").unwrap_or(60.0) as usize).clamp(1, 240);
            let req_gen = parse_query_u64(query, "gen");
            let start_seq = state.compile_seq.load(Ordering::Acquire);
            let (scene_opt, active_gen) = {
                let slot = state.slot.lock().unwrap();
                (slot.compiled.clone(), slot.gen_id)
            };
            if let Some(g) = req_gen {
                if g != active_gen {
                    return send_response(&mut stream, "409 Conflict", "application/json", br#"{"stale":true}"#);
                }
            }
            match scene_opt {
                Some(scene) => {
                    let fps = parse_query_f32(query, "fps")
                        .unwrap_or_else(|| scene.metadata().fps)
                        .clamp(1.0, 240.0);
                    let mut json = String::with_capacity(count * 1024);
                    json.push('[');
                    for i in 0..count {
                        // Abort immediately if a new compile started or scene generation changed.
                        if state.scene_gen.load(Ordering::Acquire) != active_gen
                            || state.compile_seq.load(Ordering::Acquire) != start_seq
                        {
                            return send_response(
                                &mut stream,
                                "409 Conflict",
                                "application/json",
                                br#"{"stale":true}"#,
                            );
                        }
                        if i > 0 {
                            json.push(',');
                        }
                        let t = ((start + i) as f32) / fps;
                        json.push_str(&scene.eval(t).to_json());
                    }
                    json.push(']');
                    send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
                }
                None => send_response(&mut stream, "200 OK", "application/json", b"[]"),
            }
        }
        ("GET", "/api/cues") => {
            let scene_opt = state.slot.lock().unwrap().compiled.clone();
            let json = match scene_opt {
                Some(scene) => cues_to_json(&scene.metadata().cues),
                None => "[]".to_string(),
            };
            send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
        }
        ("POST", "/api/intel/complete") => {
            let src = String::from_utf8_lossy(&body);
            let line = parse_query_u64(query, "line").unwrap_or(1) as usize;
            let col = parse_query_u64(query, "col").unwrap_or(1) as usize;
            let loader = |rel: &str| resolve_source(state, rel);
            let json = complete_json(&src, line, col, Some(&loader));
            send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
        }
        ("POST", "/api/intel/hover") => {
            let src = String::from_utf8_lossy(&body);
            let line = parse_query_u64(query, "line").unwrap_or(1) as usize;
            let col = parse_query_u64(query, "col").unwrap_or(1) as usize;
            let loader = |rel: &str| resolve_source(state, rel);
            let json = hover_json(&src, line, col, Some(&loader));
            send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
        }
        ("POST", "/api/intel/definition") => {
            let src = String::from_utf8_lossy(&body);
            let line = parse_query_u64(query, "line").unwrap_or(1) as usize;
            let col = parse_query_u64(query, "col").unwrap_or(1) as usize;
            let loader = |rel: &str| resolve_source(state, rel);
            let json = definition_json(&src, line, col, Some(&loader));
            send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
        }
        ("POST", "/api/intel/symbols") => {
            let src = String::from_utf8_lossy(&body);
            let json = symbols_json(&src);
            send_response(&mut stream, "200 OK", "application/json", json.as_bytes())
        }
        ("GET", _) => {
            let rel = if path == "/" {
                PathBuf::from("web/index.html")
            } else if let Some(s) = path.strip_prefix("/scenes/") {
                PathBuf::from("scenes").join(sanitize_rel(s))
            } else if let Some(s) = path.strip_prefix("/lib/") {
                PathBuf::from("lib").join(sanitize_rel(s))
            } else {
                PathBuf::from("web").join(sanitize_rel(path.trim_start_matches('/')))
            };
            let full = state.root.join(&rel);
            match fs::read(&full) {
                Ok(data) => send_response(&mut stream, "200 OK", content_type(&full), &data),
                Err(_) => send_response(&mut stream, "404 Not Found", "text/plain", b"not found"),
            }
        }
        _ => send_response(&mut stream, "405 Method Not Allowed", "text/plain", b"method not allowed"),
    }
}

fn list_sfgn_dir_json(dir: &Path) -> String {
    let mut names = Vec::new();
    if let Ok(rd) = fs::read_dir(dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("sfgn") {
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    names.push(name.to_string());
                }
            }
        }
    }
    names.sort();
    let mut json = String::from("[");
    for (i, n) in names.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        push_json_str(&mut json, n);
    }
    json.push(']');
    json
}

fn resolve_source(state: &AppState, raw: &str) -> Option<String> {
    let norm = normalize_rel(raw);
    if norm.is_empty() {
        return None;
    }
    let base = norm.rsplit('/').next().unwrap_or(&norm);
    {
        let map = state.local_sources.lock().unwrap();
        for key in [
            norm.as_str(),
            &format!("lib/{base}"),
            &format!("scenes/{base}"),
            base,
        ] {
            if let Some(src) = map.get(key) {
                return Some(src.clone());
            }
        }
    }
    let candidates = if norm.contains('/') {
        vec![norm.clone()]
    } else {
        vec![norm.clone(), format!("lib/{norm}"), format!("scenes/{norm}")]
    };
    for cand in candidates {
        let p = state.root.join(sanitize_rel(&cand));
        if let Ok(src) = fs::read_to_string(p) {
            return Some(src);
        }
    }
    None
}

fn normalize_rel(raw: &str) -> String {
    let mut segs = Vec::new();
    for seg in raw.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." || seg.contains('\\') {
            continue;
        }
        segs.push(seg);
    }
    segs.join("/")
}

fn sanitize_rel(raw: &str) -> PathBuf {
    let mut out = PathBuf::new();
    for seg in raw.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." || seg.contains('\\') {
            continue;
        }
        out.push(seg);
    }
    out
}

fn content_type(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "webmanifest" => "application/manifest+json; charset=utf-8",
        "wasm" => "application/wasm",
        "sfgn" => "text/plain; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        _ => "application/octet-stream",
    }
}

fn parse_query_str<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v);
            }
        }
    }
    None
}

fn url_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        if bytes[i] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[i]);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query_f32(query: &str, key: &str) -> Option<f32> {
    parse_query_str(query, key)?.parse::<f32>().ok()
}

fn parse_query_u64(query: &str, key: &str) -> Option<u64> {
    parse_query_str(query, key)?.parse::<u64>().ok()
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn send_response(stream: &mut TcpStream, status: &str, ct: &str, body: &[u8]) -> std::io::Result<()> {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {ct}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}
