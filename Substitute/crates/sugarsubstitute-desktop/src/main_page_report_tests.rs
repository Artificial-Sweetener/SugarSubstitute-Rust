// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read reports whose texts the page made long, foreign or broken.

use super::*;
use std::error::Error;

/// The storage of one queued report.
const PAYLOAD_BYTES: usize = 32768;

fn read(report: &str) -> String {
    PageReport::new(report.encode_utf16()).map(char::from).collect()
}

#[test]
fn a_report_of_ordinary_length_is_read_unchanged() {
    let report = r#"{"frame":{"id":"A1","url":"http://127.0.0.1:8188/?a=1#b","name":"say \"hi\"\n\u0007"},"n":[1,-2.5e3,true,null]}"#;
    assert_eq!(read(report), report);
}

#[test]
fn a_long_text_is_cut_and_everything_after_it_is_still_read() -> Result<(), Box<dyn Error>> {
    for filler in ["x", "\u{754c}", r"\n", r"\u754c", r"\ud83d\ude42", r"\ud800", r#"\""#, r"\\"] {
        let report =
            format!(r#"{{"url":"{}","id":"frame","last":7}}"#, filler.repeat(PAYLOAD_BYTES));
        let value: serde_json::Value = serde_json::from_str(&read(&report))?;
        let url = value["url"].as_str().ok_or("The cut text is no text")?;
        assert_eq!(url.chars().count(), TEXT, "{filler}");
        assert_eq!((&value["id"], &value["last"]), (&"frame".into(), &7.into()), "{filler}");
    }
    Ok(())
}

#[test]
fn a_broken_character_is_replaced_and_never_makes_the_report_unreadable()
-> Result<(), Box<dyn Error>> {
    let mut units: Vec<u16> = r#"{"value":""#.encode_utf16().collect();
    units.push(0xd800);
    units.extend(r#"\udc00 end"}"#.encode_utf16());
    let value: serde_json::Value = serde_json::from_reader(PageReport::new(units.into_iter()))?;
    assert_eq!(value["value"], "?? end");
    Ok(())
}

/// Every text field of the browser's own frame report, each longer than the whole storage.
#[test]
fn a_frame_report_fits_its_storage_whatever_the_page_wrote_into_it() -> Result<(), Box<dyn Error>> {
    let long = "x".repeat(PAYLOAD_BYTES);
    let fields: serde_json::Map<_, _> = [
        "parentId",
        "loaderId",
        "name",
        "url",
        "urlFragment",
        "domainAndRegistry",
        "securityOrigin",
        "mimeType",
        "unreachableUrl",
        "id",
    ]
    .into_iter()
    .map(|field| (field.to_owned(), long.clone().into()))
    .collect();
    let report = serde_json::json!({"frame": fields, "type": "Navigation"}).to_string();
    let mut output = String::new();
    output.try_reserve_exact(PAYLOAD_BYTES)?;
    let allocation = output.as_ptr();
    copy(&mut output, report.encode_utf16())?;
    assert_eq!(serde_json::from_str::<serde_json::Value>(&output)?["type"], "Navigation");
    output.clear();
    let endless = serde_json::json!(vec![0; PAYLOAD_BYTES]).to_string();
    assert!(copy(&mut output, endless.encode_utf16()).is_err());
    assert_eq!((output.as_ptr(), output.capacity()), (allocation, PAYLOAD_BYTES));
    Ok(())
}
