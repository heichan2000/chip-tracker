//! .xlsx bytes in and out. File picking lives in lib.rs.

use std::io::Cursor;

use calamine::{Data, Reader, open_workbook_auto_from_rs};
use rust_xlsxwriter::{Format, Workbook};
use serde::{Deserialize, Serialize};

/// Mirrors `string | number | null` in native.ts.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Cell {
    Null,
    Number(f64),
    Text(String),
}

/// Mirrors `XlsxSheet` in native.ts. The first row is the header.
#[derive(Debug, Clone, Deserialize)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<Cell>>,
}

pub fn write(sheets: &[Sheet]) -> Result<Vec<u8>, String> {
    let mut wb = Workbook::new();
    let bold = Format::new().set_bold();
    for sheet in sheets {
        let ws = wb.add_worksheet();
        ws.set_name(&sheet.name).map_err(|e| format!("sheet name \"{}\": {e}", sheet.name))?;
        for (r, row) in sheet.rows.iter().enumerate() {
            let r = u32::try_from(r).map_err(|_| "too many rows")?;
            for (c, cell) in row.iter().enumerate() {
                let c = u16::try_from(c).map_err(|_| "too many columns")?;
                let res = match (cell, r == 0) {
                    (Cell::Null, _) => continue,
                    (Cell::Number(n), true) => ws.write_number_with_format(r, c, *n, &bold).map(|_| ()),
                    (Cell::Number(n), false) => ws.write_number(r, c, *n).map(|_| ()),
                    (Cell::Text(s), true) => ws.write_string_with_format(r, c, s, &bold).map(|_| ()),
                    (Cell::Text(s), false) => ws.write_string(r, c, s).map(|_| ()),
                };
                res.map_err(|e| format!("{}!R{}C{}: {e}", sheet.name, r + 1, c + 1))?;
            }
        }
        ws.set_freeze_panes(1, 0).map_err(|e| e.to_string())?;
        ws.autofit();
    }
    wb.save_to_buffer().map_err(|e| e.to_string())
}

fn cell(d: &Data) -> Cell {
    match d {
        Data::Empty => Cell::Null,
        Data::Int(i) => Cell::Number(*i as f64),
        Data::Float(f) => Cell::Number(*f),
        Data::String(s) => Cell::Text(s.clone()),
        Data::Bool(b) => Cell::Text(if *b { "TRUE" } else { "FALSE" }.into()),
        Data::DateTime(dt) => match dt.as_datetime() {
            Some(t) => Cell::Text(t.format("%Y-%m-%dT%H:%M:%S").to_string()),
            None => Cell::Number(dt.as_f64()),
        },
        Data::DateTimeIso(s) | Data::DurationIso(s) => Cell::Text(s.clone()),
        Data::Error(e) => Cell::Text(e.to_string()),
    }
}

/// The first sheet's cells, positioned from A1 (leading empty rows/columns kept as null).
pub fn read_first_sheet(bytes: Vec<u8>) -> Result<Vec<Vec<Cell>>, String> {
    let mut wb = open_workbook_auto_from_rs(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let range = wb.worksheet_range_at(0).ok_or("workbook has no sheets")?.map_err(|e| e.to_string())?;
    let Some((r0, c0)) = range.start() else { return Ok(Vec::new()) };
    let mut out: Vec<Vec<Cell>> = (0..r0).map(|_| Vec::new()).collect();
    for row in range.rows() {
        let mut cells = vec![Cell::Null; c0 as usize];
        cells.extend(row.iter().map(cell));
        out.push(cells);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_header_numbers_text_and_blanks() {
        let sheets = vec![
            Sheet {
                name: "Chips".into(),
                rows: vec![
                    vec![Cell::Text("Chip ID".into()), Cell::Text("µm left".into()), Cell::Text("Note".into())],
                    vec![Cell::Text("A-001".into()), Cell::Number(12.5), Cell::Null],
                    vec![Cell::Text("A-002".into()), Cell::Number(3.0), Cell::Text("chipped edge".into())],
                ],
            },
            Sheet { name: "Second".into(), rows: vec![vec![Cell::Text("x".into())]] },
        ];
        let bytes = write(&sheets).unwrap();
        assert_eq!(&bytes[..2], b"PK");
        let rows = read_first_sheet(bytes).unwrap();
        assert_eq!(rows[0], sheets[0].rows[0]);
        assert_eq!(rows[1][..2], sheets[0].rows[1][..2]);
        assert!(rows[1].get(2).is_none_or(|c| *c == Cell::Null));
        assert_eq!(rows[2], sheets[0].rows[2]);
    }

    #[test]
    fn bad_sheet_name_is_an_error() {
        let err = write(&[Sheet { name: "a/b".into(), rows: vec![] }]).unwrap_err();
        assert!(err.contains("a/b"), "{err}");
    }

    #[test]
    fn garbage_is_an_error_not_a_panic() {
        assert!(read_first_sheet(b"not a workbook".to_vec()).is_err());
    }
}
