// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Qualify output request targets without opening files or network connections.

use super::*;

mod animation;

fn reference(json: &str) -> Result<CanvasFileReference, Box<dyn Error>> {
    Ok(CanvasFileReference::decode(json.as_bytes())?)
}

#[test]
fn encodes_exact_unicode_query_values_without_accepting_a_destination() -> Result<(), Box<dyn Error>>
{
    let file =
        reference(r#"{"filename":"résumé &?#%.png","subfolder":"batch/🌈 &","type":"output"}"#)?;
    let target = ComfyViewTarget::new(&file)?;
    let query = target.as_str().strip_prefix("/api/view?").ok_or("Unexpected target")?;
    let values: Vec<_> = url::form_urlencoded::parse(query.as_bytes()).into_owned().collect();
    assert_eq!(
        values,
        [
            ("filename".into(), "résumé &?#%.png".into()),
            ("subfolder".into(), "batch/🌈 &".into()),
            ("type".into(), "output".into()),
        ]
    );
    let temporary =
        reference(r#"{"filename":"image.png","subfolder":"project\\nested","type":"temp"}"#)?;
    let target = ComfyViewTarget::new(&temporary)?;
    let query = target.as_str().strip_prefix("/api/view?").ok_or("Unexpected target")?;
    let values: Vec<_> = url::form_urlencoded::parse(query.as_bytes()).into_owned().collect();
    assert_eq!(
        values,
        [
            ("filename".into(), "image.png".into()),
            ("subfolder".into(), "project/nested".into()),
            ("type".into(), "temp".into()),
        ]
    );
    Ok(())
}

#[test]
fn rejects_traversal_absolute_paths_root_overrides_and_oversized_targets()
-> Result<(), Box<dyn Error>> {
    for json in [
        r#"{"filename":"../outside.png","subfolder":"","type":"output"}"#,
        r#"{"filename":"a..b.png","subfolder":"","type":"output"}"#,
        r#"{"filename":"image.png[input]","subfolder":"","type":"output"}"#,
        r#"{"filename":"C:\\image.png","subfolder":"","type":"output"}"#,
        r#"{"filename":"","subfolder":"","type":"output"}"#,
        r#"{"filename":"image.png","subfolder":"../other","type":"output"}"#,
        r#"{"filename":"image.png","subfolder":"/absolute","type":"output"}"#,
        r#"{"filename":"image.png","subfolder":"line\nfeed","type":"output"}"#,
    ] {
        assert!(ComfyViewTarget::new(&reference(json)?).is_err(), "accepted {json}");
    }
    let huge =
        format!(r#"{{"filename":"{}.png","subfolder":"","type":"output"}}"#, "🌈".repeat(2048));
    assert_eq!(ComfyViewTarget::new(&reference(&huge)?), Err(ComfyViewError::TooLarge));
    Ok(())
}

#[test]
fn filename_extension_selects_one_closed_encoded_format() -> Result<(), Box<dyn Error>> {
    for (filename, format) in [
        ("image.png", ComfyOutputFormat::Png),
        ("batch/IMAGE.PNG", ComfyOutputFormat::Png),
        ("image.jpg", ComfyOutputFormat::Jpeg),
        ("image.JPG", ComfyOutputFormat::Jpeg),
        ("nested/image.Jpeg", ComfyOutputFormat::Jpeg),
        ("archive.tar.jpeg", ComfyOutputFormat::Jpeg),
    ] {
        let json = format!(r#"{{"filename":"{filename}","subfolder":"","type":"output"}}"#);
        assert_eq!(ComfyViewTarget::new(&reference(&json)?)?.format(), format, "{filename}");
    }
    for filename in ["image.webp", "image", "image.png.txt", ".png", "image.jpe", "image.gif"] {
        let json = format!(r#"{{"filename":"{filename}","subfolder":"","type":"output"}}"#);
        assert_eq!(
            ComfyViewTarget::new(&reference(&json)?),
            Err(ComfyViewError::Format),
            "{filename}"
        );
    }
    assert_eq!(ComfyOutputFormat::Png.content_type(), "image/png");
    assert_eq!(ComfyOutputFormat::Jpeg.content_type(), "image/jpeg");
    assert_eq!(ComfyOutputFormat::Jpeg.signature(), [0xff, 0xd8, 0xff]);
    Ok(())
}

#[test]
fn output_artifact_identity_accepts_only_canonical_digests_and_positive_bounded_bytes()
-> Result<(), Box<dyn Error>> {
    let identity = OutputArtifactIdentity::new(&"ab".repeat(32), 8589934592)?;
    assert_eq!(identity.digest(), &[0xab; 32]);
    assert_eq!(identity.bytes(), 8589934592);
    for digest in ["A".repeat(64), "0".repeat(63), "0".repeat(65), "g".repeat(64)] {
        assert!(OutputArtifactIdentity::new(&digest, 1).is_err());
    }
    for bytes in [0, 8589934593, u64::MAX] {
        assert!(OutputArtifactIdentity::new(&"0".repeat(64), bytes).is_err());
    }
    Ok(())
}
#[test]
fn artifact_targets_admit_browser_media_without_widening_native_image_decoding()
-> Result<(), Box<dyn Error>> {
    for (filename, format) in [
        ("clip.webp", ComfyOutputFormat::Webp),
        ("clip.gif", ComfyOutputFormat::Gif),
        ("clip.mp4", ComfyOutputFormat::Mp4),
        ("clip.webm", ComfyOutputFormat::Webm),
        ("clip.apng", ComfyOutputFormat::Apng),
    ] {
        let file =
            reference(&format!(r#"{{"filename":"{filename}","subfolder":"","type":"temp"}}"#))?;
        assert_eq!(ComfyViewTarget::new(&file), Err(ComfyViewError::Format));
        let target = ComfyViewTarget::artifact(&file)?;
        assert_eq!(target.format(), format);
        assert!(target.as_str().ends_with("type=temp"));
        assert_eq!(ComfyOutputFormat::from_filename(filename), None);
        assert!(ComfyOutputFormat::from_artifact_filename(filename).is_some());
    }
    Ok(())
}
#[test]
fn artifact_filename_permits_ordinary_embedded_dots_without_admitting_traversal()
-> Result<(), Box<dyn Error>> {
    let file =
        reference(r#"{"filename":"result..final.gif","subfolder":"batch","type":"output"}"#)?;
    assert!(ComfyViewTarget::artifact(&file).is_ok());
    let traversal = reference(r#"{"filename":"../outside.gif","subfolder":"","type":"output"}"#)?;
    assert!(ComfyViewTarget::artifact(&traversal).is_err());
    Ok(())
}
