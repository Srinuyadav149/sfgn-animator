//! Headless, UI-free CLI for the SFGN Animator.
//!
//! Subcommands:
//!   anim-cli check   <scene.sfgn>
//!   anim-cli cues    <scene.sfgn> [--chapters]
//!   anim-cli mermaid <scene.sfgn>
//!   anim-cli dump    <scene.sfgn> [--fps N] [--out path.ndjson]

use std::fs;
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anim_core::{CompiledScene, compile_with_loader, cues_to_json, default_registry};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        eprintln!("Usage:");
        eprintln!("  anim-cli check   <scene.sfgn>");
        eprintln!("  anim-cli cues    <scene.sfgn> [--chapters]");
        eprintln!("  anim-cli mermaid <scene.sfgn>");
        eprintln!("  anim-cli dump    <scene.sfgn> [--fps N] [--out path.ndjson]");
        return ExitCode::FAILURE;
    }

    let cmd = args[0].as_str();
    let scene_path = PathBuf::from(&args[1]);
    let scene = match load_and_compile(&scene_path) {
        Ok(s) => s,
        Err(msg) => {
            eprintln!("{msg}");
            return ExitCode::FAILURE;
        }
    };

    match cmd {
        "check" => {
            let m = scene.metadata();
            println!(
                "OK: {} ({:.0}x{:.0} @ {:.0}fps, {:.2}s, {} nodes, {} cues)",
                m.title,
                m.width,
                m.height,
                m.fps,
                m.duration,
                m.node_count,
                m.cues.len()
            );
            ExitCode::SUCCESS
        }
        "cues" => {
            let chapters = args.iter().any(|a| a == "--chapters");
            let m = scene.metadata();
            if chapters {
                println!("00:00 Intro");
                for cue in &m.cues {
                    let secs = cue.time.round().max(0.0) as u64;
                    let mm = secs / 60;
                    let ss = secs % 60;
                    println!("{mm:02}:{ss:02} {}", cue.label);
                }
            } else {
                println!("{}", cues_to_json(&m.cues));
            }
            ExitCode::SUCCESS
        }
        "mermaid" => {
            print!("{}", scene.metadata().mermaid);
            ExitCode::SUCCESS
        }
        "dump" => {
            let m = scene.metadata();
            let fps = flag_value(&args, "--fps")
                .and_then(|v| v.parse::<f32>().ok())
                .unwrap_or(m.fps)
                .clamp(1.0, 240.0);
            let out_path = flag_value(&args, "--out");
            let total_frames = ((m.duration * fps).round() as usize).max(1);

            let res: io::Result<()> = match out_path {
                Some(p) => fs::File::create(p)
                    .and_then(|f| write_ndjson(&scene, fps, total_frames, BufWriter::new(f))),
                None => {
                    let stdout = io::stdout();
                    write_ndjson(&scene, fps, total_frames, BufWriter::new(stdout.lock()))
                }
            };
            if let Err(e) = res {
                eprintln!("dump failed: {e}");
                return ExitCode::FAILURE;
            }
            eprintln!("Dumped {total_frames} frames @ {fps:.0}fps ({:.2}s)", m.duration);
            ExitCode::SUCCESS
        }
        other => {
            eprintln!("unknown subcommand '{other}'");
            ExitCode::FAILURE
        }
    }
}

fn load_and_compile(path: &Path) -> Result<CompiledScene, String> {
    let src = fs::read_to_string(path)
        .map_err(|e| format!("failed to read '{}': {e}", path.display()))?;
    // Resolve `<"lib/...">` portals relative to scene parent, then workspace root (parent's parent / cwd).
    let scene_dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
    let cwd = std::env::current_dir().unwrap_or_default();
    let loader = |rel: &str| {
        let safe = sanitize_rel(rel);
        for base in [scene_dir.as_path(), cwd.as_path()] {
            let candidate = base.join(&safe);
            if let Ok(text) = fs::read_to_string(&candidate) {
                return Some(text);
            }
        }
        None
    };
    let registry = default_registry();
    compile_with_loader(&src, &registry, Some(&loader)).map_err(|errs| {
        errs.iter()
            .map(|e| format!("[{}:{}] {}:{}: {}", e.stage, e.code, e.line, e.col, e.message))
            .collect::<Vec<_>>()
            .join("\n")
    })
}

fn write_ndjson<W: Write>(
    scene: &CompiledScene,
    fps: f32,
    total_frames: usize,
    mut w: W,
) -> io::Result<()> {
    for i in 0..total_frames {
        let t = (i as f32) / fps;
        writeln!(w, "{}", scene.eval(t).to_json())?;
    }
    w.flush()
}

fn flag_value<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.windows(2)
        .find(|w| w[0] == name)
        .map(|w| w[1].as_str())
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
