//! Built-in format adapters converting opaque SFGN blocks into pure Core IR.
//!
//! Each adapter is completely independent and can be replaced, removed, or tested alone.

pub mod anim;
pub mod csv;
pub mod expr;

pub use anim::AnimAdapter;
pub use csv::CsvAdapter;
pub use expr::ExprAdapter;

use crate::adapter::AdapterRegistry;

/// Registers the default built-in adapters (`csv`, `anim`, `expr`).
pub fn default_registry() -> AdapterRegistry {
    AdapterRegistry::new()
        .with(CsvAdapter)
        .with(AnimAdapter)
        .with(ExprAdapter)
}
