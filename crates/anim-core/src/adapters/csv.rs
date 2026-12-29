//! Independent `"""csv` adapter lowering CSV tables into Core IR [`SignalTable`]s.

use crate::adapter::{AdapterCtx, FormatAdapter, OpaqueBlock};
use crate::commands::DiagError;
use crate::ir::{CorePatch, SignalTable, SignalVal, parse_num_literal};

#[derive(Debug, Default, Clone, Copy)]
pub struct CsvAdapter;

impl FormatAdapter for CsvAdapter {
    fn name(&self) -> &'static str {
        "csv"
    }

    fn phase(&self) -> u8 {
        0
    }

    fn lower_block(
        &self,
        _ctx: &AdapterCtx,
        block: &OpaqueBlock<'_>,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        if !block.tag.eq_ignore_ascii_case("csv") {
            return None;
        }
        Some(match parse_csv(block.raw) {
            Ok(table) => {
                let mut patch = CorePatch::default();
                patch.tables.push((block.node_name.to_string(), table));
                Ok(patch)
            }
            Err(msg) => Err(vec![DiagError::new("csv", "T001", block.line, block.col, msg)]),
        })
    }
}

pub fn parse_csv(raw: &str) -> Result<SignalTable, String> {
    let mut lines = raw
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'));

    let header = lines
        .next()
        .ok_or_else(|| "csv block is empty (missing header row)".to_string())?;
    let columns: Vec<String> = header.split(',').map(|c| c.trim().to_string()).collect();
    if columns.is_empty() || columns.iter().any(|c| c.is_empty()) {
        return Err("csv header contains an empty column name".into());
    }

    let mut rows = Vec::new();
    for (idx, line) in lines.enumerate() {
        let cells: Vec<&str> = line.split(',').map(str::trim).collect();
        if cells.len() != columns.len() {
            return Err(format!(
                "csv row {} has {} columns, expected {}",
                idx + 1,
                cells.len(),
                columns.len()
            ));
        }
        let vals = cells
            .into_iter()
            .map(|c| match parse_num_literal(c) {
                Some(n) => SignalVal::Num(n),
                None => SignalVal::Str(c.to_string()),
            })
            .collect();
        rows.push(vals);
    }

    Ok(SignalTable { columns, rows })
}
