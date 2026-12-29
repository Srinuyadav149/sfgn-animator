//! Zero-dependency WebAssembly bridge exposing `anim-core` via a tiny C ABI.
//!
//! Exports:
//! - `alloc(len) -> ptr` / `dealloc(ptr, len)`: host copies UTF-8 bytes into WASM linear memory
//! - `register_source(path_ptr, path_len, src_ptr, src_len) -> status`: register `<"lib/...">` portal files
//! - `clear_sources()`: clear registered external portal sources
//! - `compile(ptr, len) -> status` (`1` = ok, `0` = err); JSON response read via `result_ptr`/`result_len`
//! - `render_frame(time_sec) -> status`; `FrameData` JSON read via `result_ptr`/`result_len`
//! - `cues_json() -> status`; cues JSON array read via `result_ptr`/`result_len`
//! - `complete(ptr, len, line, col) -> status`; autocomplete items JSON array (1-based line/col)
//! - `hover(ptr, len, line, col) -> status`; hover doc JSON object (1-based line/col)
//! - `definition(ptr, len, line, col) -> status`; go-to-definition JSON object (1-based line/col)
//! - `symbols(ptr, len) -> status`; document outline symbols JSON array
//! - `result_ptr() -> ptr` / `result_len() -> len`: slice into the most recent JSON response buffer

use std::collections::HashMap;
use std::sync::Mutex;

use anim_core::intel::{complete_json, definition_json, hover_json, symbols_json};
use anim_core::{
    CompiledScene, compile_with_loader, cues_to_json, default_registry, errors_to_json,
};

struct EngineState {
    scene: Option<CompiledScene>,
    last_json: String,
    sources: HashMap<String, String>,
}

static STATE: Mutex<Option<EngineState>> = Mutex::new(None);

fn with_state<R>(f: impl FnOnce(&mut EngineState) -> R) -> R {
    let mut guard = STATE.lock().unwrap();
    let st = guard.get_or_insert_with(|| EngineState {
        scene: None,
        last_json: String::new(),
        sources: HashMap::new(),
    });
    f(st)
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` must have been returned by `alloc(len)` and not previously freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        unsafe {
            let _ = Vec::from_raw_parts(ptr, 0, len);
        }
    }
}

/// Registers an external `.sfgn` library file for `<"path.sfgn">` portal resolution.
///
/// # Safety
/// Pointers must reference valid UTF-8 bytes in WASM linear memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn register_source(
    path_ptr: *const u8,
    path_len: usize,
    src_ptr: *const u8,
    src_len: usize,
) -> u32 {
    let path_b = unsafe { std::slice::from_raw_parts(path_ptr, path_len) };
    let src_b = unsafe { std::slice::from_raw_parts(src_ptr, src_len) };
    let (Ok(path), Ok(src)) = (std::str::from_utf8(path_b), std::str::from_utf8(src_b)) else {
        return 0;
    };
    with_state(|st| {
        st.sources.insert(path.to_string(), src.to_string());
    });
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn clear_sources() {
    with_state(|st| st.sources.clear());
}

/// # Safety
/// `ptr..ptr+len` must point to valid UTF-8 bytes inside WASM linear memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn compile(ptr: *const u8, len: usize) -> u32 {
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(src) = std::str::from_utf8(slice) else {
        with_state(|st| {
            st.last_json = r#"{"ok":false,"errors":[{"stage":"wasm","code":"W001","line":1,"col":1,"message":"input is not valid UTF-8"}]}"#.to_string();
        });
        return 0;
    };

    with_state(|st| {
        let sources = &st.sources;
        let loader = |path: &str| sources.get(path).cloned();
        let registry = default_registry();
        match compile_with_loader(src, &registry, Some(&loader)) {
            Ok(scene) => {
                st.last_json = scene.metadata().to_ok_json();
                st.scene = Some(scene);
                1
            }
            Err(errors) => {
                st.last_json = errors_to_json(&errors);
                0
            }
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn render_frame(time_sec: f32) -> u32 {
    with_state(|st| match st.scene.as_ref() {
        Some(scene) => {
            st.last_json = scene.eval(time_sec).to_json();
            1
        }
        None => {
            st.last_json = r##"{"time":0,"width":1920,"height":1080,"bg":"#0f172a","cmds":[]}"##.to_string();
            0
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn cues_json() -> u32 {
    with_state(|st| match st.scene.as_ref() {
        Some(scene) => {
            st.last_json = cues_to_json(&scene.metadata().cues);
            1
        }
        None => {
            st.last_json = "[]".to_string();
            0
        }
    })
}

/// Context-aware autocomplete items as JSON array (`line`, `col` are 1-based).
///
/// # Safety
/// `ptr..ptr+len` must point to valid UTF-8 bytes inside WASM linear memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn complete(ptr: *const u8, len: usize, line: u32, col: u32) -> u32 {
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(src) = std::str::from_utf8(slice) else {
        return 0;
    };
    with_state(|st| {
        let sources = &st.sources;
        let loader = |path: &str| sources.get(path).cloned();
        st.last_json = complete_json(src, line as usize, col as usize, Some(&loader));
        1
    })
}

/// Hover documentation JSON for token at 1-based `(line, col)`.
///
/// # Safety
/// `ptr..ptr+len` must point to valid UTF-8 bytes inside WASM linear memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hover(ptr: *const u8, len: usize, line: u32, col: u32) -> u32 {
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(src) = std::str::from_utf8(slice) else {
        return 0;
    };
    with_state(|st| {
        let sources = &st.sources;
        let loader = |path: &str| sources.get(path).cloned();
        st.last_json = hover_json(src, line as usize, col as usize, Some(&loader));
        1
    })
}

/// Go-to-definition JSON for token at 1-based `(line, col)`.
///
/// # Safety
/// `ptr..ptr+len` must point to valid UTF-8 bytes inside WASM linear memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn definition(ptr: *const u8, len: usize, line: u32, col: u32) -> u32 {
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(src) = std::str::from_utf8(slice) else {
        return 0;
    };
    with_state(|st| {
        let sources = &st.sources;
        let loader = |path: &str| sources.get(path).cloned();
        st.last_json = definition_json(src, line as usize, col as usize, Some(&loader));
        1
    })
}

/// Document outline (`symbols`) as JSON array.
///
/// # Safety
/// `ptr..ptr+len` must point to valid UTF-8 bytes inside WASM linear memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn symbols(ptr: *const u8, len: usize) -> u32 {
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(src) = std::str::from_utf8(slice) else {
        return 0;
    };
    with_state(|st| {
        st.last_json = symbols_json(src);
        1
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn result_ptr() -> *const u8 {
    with_state(|st| st.last_json.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize {
    with_state(|st| st.last_json.len())
}
