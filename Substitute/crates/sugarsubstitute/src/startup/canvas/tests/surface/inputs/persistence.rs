// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Restore input documents across a restart and rebuild them when the archive is corrupt.

use super::*;
use sugarsubstitute_application::workspace_session::close_save::{SaveFailure, SaveVerdict};
use sugarsubstitute_contracts::execution::Moment;

/// Debounce periods that may elapse on the fixture clock before an absent save counts as lost.
const SAVE_PERIODS: u32 = 16;

/// The session directory below a fixture anchor.
fn session_directory(anchor: &std::path::Path) -> std::path::PathBuf {
    anchor.join("user").join("input-canvas")
}

#[test]
fn embedded_canvas_cache_stays_below_the_installation_user_directory() -> Result<(), Box<dyn Error>>
{
    let directory = anchor()?;
    let mut inputs = Inputs::start(directory.path())?;
    inputs.workflow(sync(None))?;
    let namespace = sugarsubstitute_supervision::setup_storage::cache::DIRECTORY;
    assert!(directory.path().join("user").join(namespace).is_dir());
    assert!(!directory.path().join(namespace).exists());
    inputs.close()
}

impl Inputs {
    /// Let autosave debounce periods elapse on the fixture clock and deliver completions until
    /// `saved` holds. The clock advances again only after a quiet stretch, so a running save never
    /// outlives its deadline on the fixture clock; a save that could not be admitted retries
    /// after the next quiet period.
    fn save_until(&mut self, saved: impl Fn() -> bool) -> Result<(), Box<dyn Error>> {
        // Observe the latest change before its quiet period elapses.
        self.ask("context.request", None)?;
        for _ in 0..SAVE_PERIODS {
            if saved() {
                return Ok(());
            }
            self.clock.0.fetch_add(3_000_000_000, Ordering::SeqCst);
            // The quiet stretch ends once the canvas is idle with the save still absent.
            let mut idle = 0;
            while !saved() {
                let observed = self.wake.revision();
                self.ask("context.request", None)?;
                if !saved() && !self.await_progress(observed, &mut idle)? {
                    break;
                }
            }
        }
        if saved() { Ok(()) } else { Err("The input documents were not saved".into()) }
    }
}

#[test]
fn a_brush_stroke_made_through_editing_is_restored_after_a_restart() -> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let mut first = Inputs::start(directory.path())?;
    let result = first.workflow(sync(None))?;
    let image = synced(&result, "image")?.clone();
    let empty = layer(&image, "empty")?;
    first.workflow(activate(Some("image"), Some("empty"), "input"))?;
    first.context_until(|document| document["id"] == image["document"]["id"])?;
    first.save_until(|| archive.is_file())?;
    let saved = std::fs::read(&archive)?;
    let mask = json!([{"kind":"layer", "layerId":empty}]);
    let blank = first.ask("source.request", Some(capture_command(&image["document"], &mask)))?;

    let brush = first.ask("edit.request", Some(json!({"type":"tool", "tool":"brush"})))?;
    assert_eq!(brush["result"]["state"]["tool"], "brush", "{brush}");
    first.drag(&[[2.0, 3.0], [6.0, 3.0]])?;
    first.release()?;
    let state = first.ask("edit.request", Some(json!({"type":"state"})))?;
    assert_eq!(state["result"]["state"]["history"]["undo"], true, "{state}");
    let painted = first.ask("source.request", Some(capture_command(&image["document"], &mask)))?;
    assert_ne!(
        painted["result"]["snapshots"][0]["pixels"], blank["result"]["snapshots"][0]["pixels"],
        "the stroke painted the mask"
    );
    first.save_until(|| std::fs::read(&archive).is_ok_and(|bytes| bytes != saved))?;
    first.close()?;

    let mut second = Inputs::start(directory.path())?;
    second.workflow(sync(None))?;
    second.context_until(|document| document["id"] == image["document"]["id"])?;
    let restored =
        second.ask("source.request", Some(capture_command(&image["document"], &mask)))?;
    assert_eq!(
        restored["result"]["snapshots"][0]["pixels"],
        painted["result"]["snapshots"][0]["pixels"]
    );
    second.close()
}

#[test]
fn restored_documents_keep_their_identities_layers_and_mask_content_across_a_restart()
-> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let mut first = Inputs::start(directory.path())?;
    let result = first.workflow(sync(Some("mask.png")))?;
    let image = synced(&result, "image")?.clone();
    let resize = json!({"type":"resize", "workflow":WORKFLOW, "surface":"latent", "width":7,
        "height":3, "mode":{"kind":"canvas", "anchor":"center"}});
    let resized = first.workflow(resize)?;
    let latent = synced(&resized, "latent")?.clone();
    first.workflow(activate(Some("image"), Some("painted"), "input"))?;
    first.context_until(|document| document["id"] == image["document"]["id"])?;
    let mask = json!([{"kind":"layer", "layerId":"layer-2"}]);
    let painted = first.ask("source.request", Some(capture_command(&image["document"], &mask)))?;
    first.save_until(|| archive.is_file())?;
    first.close()?;
    // The same reference now names a different file; the restored mask must not reload it.
    let output = directory.path().join("canvas-qualification-output");
    rgba(&output.join("mask.png"), 8, 6, |_, _| [255, 0, 0, 255])?;

    let mut second = Inputs::start(directory.path())?;
    let result = second.workflow(sync(Some("mask.png")))?;
    assert_eq!(synced(&result, "image")?, &image);
    assert_eq!(synced(&result, "latent")?, &latent);
    // The archived Input route returns once the image's base has loaded again.
    second.context_until(|document| document["id"] == image["document"]["id"])?;
    let restored =
        second.ask("source.request", Some(capture_command(&image["document"], &mask)))?;
    assert_eq!(
        restored["result"]["snapshots"][0]["pixels"],
        painted["result"]["snapshots"][0]["pixels"]
    );
    let current = second.ask("source.request", Some(json!({"type":"context"})))?;
    assert_eq!(current["result"]["currentLayerId"], "layer-2");
    // A surface created after the restart continues the archived identity allocation.
    let mut extended = surfaces(None);
    let added = json!({"key":"later", "label":"Later", "base":{"kind":"blank", "width":2,
        "height":2}, "masks":[]});
    extended.as_array_mut().ok_or("Surfaces are not a list")?.push(added);
    let grown =
        second.workflow(json!({"type":"sync", "workflow":WORKFLOW, "surfaces":extended}))?;
    let ids = ["image", "latent", "later"]
        .map(|key| synced(&grown, key).map(|surface| surface["document"]["id"].clone()));
    let [image_id, latent_id, later_id] = ids;
    assert_ne!(later_id?, image_id?);
    assert_ne!(synced(&grown, "later")?["document"]["id"], latent_id?);
    second.close()
}

#[test]
fn a_corrupt_archive_is_kept_as_evidence_while_documents_rebuild_from_the_workflow()
-> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let session = session_directory(directory.path());
    std::fs::create_dir_all(&session)?;
    std::fs::write(session.join("input-documents.ssdoc"), b"not an input-document archive")?;
    let mut inputs = Inputs::start(directory.path())?;
    let result = inputs.workflow(sync(None))?;
    assert_eq!(result["kind"], "synced", "{result}");
    assert_eq!(layer(synced(&result, "image")?, "painted")?, "layer-2");
    let evidence = || {
        std::fs::read_dir(&session).is_ok_and(|entries| {
            entries.flatten().any(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                name.starts_with("input-documents.rejected-") && name.ends_with(".ssdoc")
            })
        })
    };
    inputs.save_until(|| {
        evidence()
            && std::fs::read(session.join("input-documents.ssdoc"))
                .is_ok_and(|bytes| bytes.starts_with(b"SSINDOC\0"))
    })?;
    inputs.close()
}

#[test]
fn closing_saves_edits_made_before_the_autosave_debounce_elapses() -> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let mut first = Inputs::start(directory.path())?;
    first.workflow(sync(None))?;
    first.save_until(|| archive.is_file())?;
    let saved = std::fs::read(&archive)?;
    // The edit lands on the fixture clock with no time for its debounce to elapse.
    let resize = json!({"type":"resize", "workflow":WORKFLOW, "surface":"latent", "width":7,
        "height":3, "mode":{"kind":"scale", "resampling":"nearest"}});
    let resized = first.workflow(resize)?;
    let latent = synced(&resized, "latent")?.clone();
    first.close()?;
    assert_ne!(std::fs::read(&archive)?, saved, "close saved the edit");

    let mut second = Inputs::start(directory.path())?;
    let result = second.workflow(sync(None))?;
    assert_eq!(synced(&result, "latent")?, &latent);
    second.close()
}

/// The close save's input verdict at the fixture clock's current moment.
fn verdict(inputs: &Inputs) -> Option<SaveVerdict> {
    inputs.canvas.input_close_verdict(Moment::from_nanos(inputs.clock.0.load(Ordering::SeqCst)))
}

/// A graceful cutoff `seconds` after the fixture clock's current moment.
fn cutoff_after(inputs: &Inputs, seconds: u64) -> Moment {
    Moment::from_nanos(inputs.clock.0.load(Ordering::SeqCst) + seconds * 1_000_000_000)
}

#[test]
fn the_close_save_writes_unsaved_input_edits_while_the_canvas_stays_open()
-> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let mut first = Inputs::start(directory.path())?;
    first.workflow(sync(None))?;
    first.save_until(|| archive.is_file())?;
    let saved = std::fs::read(&archive)?;
    let resize = json!({"type":"resize", "workflow":WORKFLOW, "surface":"latent", "width":7,
        "height":3, "mode":{"kind":"scale", "resampling":"nearest"}});
    let latent = synced(&first.workflow(resize)?, "latent")?.clone();
    let cutoff = cutoff_after(&first, 10);
    first.canvas.begin_close_save(cutoff)?;
    // The final save is owned work submitted before any exit intent or canvas close.
    first.until("The final input save never settled", |inputs| verdict(inputs).is_some())?;
    assert_eq!(verdict(&first), Some(SaveVerdict::Saved));
    assert!(first.canvas.cutoff.is_none(), "the canvas is still open");
    assert_ne!(std::fs::read(&archive)?, saved, "the close save wrote the edit");
    first.close()?;

    let mut second = Inputs::start(directory.path())?;
    assert_eq!(synced(&second.workflow(sync(None))?, "latent")?, &latent);
    second.close()
}

#[test]
fn a_failed_final_input_write_is_reported_failed_and_keeps_the_previous_archive()
-> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let session = session_directory(directory.path());
    let archive = session.join("input-documents.ssdoc");
    let mut first = Inputs::start(directory.path())?;
    first.workflow(sync(None))?;
    first.save_until(|| archive.is_file())?;
    let resize = json!({"type":"resize", "workflow":WORKFLOW, "surface":"latent", "width":7,
        "height":3, "mode":{"kind":"scale", "resampling":"nearest"}});
    first.workflow(resize)?;
    // Fault injection at the store write: the archive leaf cannot be replaced.
    let previous = std::fs::read(&archive)?;
    std::fs::remove_file(&archive)?;
    std::fs::create_dir(&archive)?;
    first.canvas.begin_close_save(cutoff_after(&first, 10))?;
    first.until("The final input save never settled", |inputs| verdict(inputs).is_some())?;
    assert_eq!(verdict(&first), Some(SaveVerdict::Failed(SaveFailure::Storage)));
    std::fs::remove_dir(&archive)?;
    std::fs::write(&archive, &previous)?;
    first.close()
}

#[test]
fn a_final_input_save_unfinished_at_the_cutoff_is_stale() -> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let mut first = Inputs::start(directory.path())?;
    first.workflow(sync(None))?;
    first.save_until(|| archive.is_file())?;
    let resize = json!({"type":"resize", "workflow":WORKFLOW, "surface":"latent", "width":7,
        "height":3, "mode":{"kind":"scale", "resampling":"nearest"}});
    first.workflow(resize)?;
    let edited = Moment::from_nanos(first.clock.0.load(Ordering::SeqCst));
    // An already-reached cutoff: the save is stopped before it replaces the archive.
    let cutoff = Moment::from_nanos(first.clock.0.load(Ordering::SeqCst));
    first.canvas.begin_close_save(cutoff)?;
    first.until("The final input save never settled", |inputs| verdict(inputs).is_some())?;
    assert!(
        matches!(verdict(&first), Some(SaveVerdict::Stale { since }) if since <= edited),
        "{:?}",
        verdict(&first)
    );
    first.close()
}

/// When the input documents' next automatic save is due, on the fixture clock.
fn autosave_due(inputs: &Inputs) -> Option<Moment> {
    inputs.canvas.session.as_ref().and_then(|session| session.input_autosave_deadline())
}

/// Move the fixture clock to `moment`; it never moves backwards.
fn advance_to(inputs: &Inputs, moment: Moment) {
    inputs.clock.0.fetch_max(moment.as_nanos(), Ordering::SeqCst);
}

/// Whether an automatic save job is running, replacing the archive file.
fn autosave_saving(inputs: &Inputs) -> bool {
    inputs.canvas.session.as_ref().is_some_and(|session| session.input_autosave_saving())
}

/// Start the save due at `due` on the fixture clock and observe its outcome. Returns the next
/// deadline: `None` when the save landed, or its retry after a failure.
fn save_due(inputs: &mut Inputs, due: Moment) -> Result<Option<Moment>, Box<dyn Error>> {
    advance_to(inputs, due);
    inputs.until("The due save did not start", |inputs| autosave_due(inputs) != Some(due))?;
    inputs.until("The due save did not finish", |inputs| !autosave_saving(inputs))?;
    Ok(autosave_due(inputs))
}

/// Land every scheduled save, so nothing replaces the archive until the next change. Files of
/// a running save are never opened here: on Windows a reader holding the archive fails its
/// replacement.
fn settle_saves(inputs: &mut Inputs) -> Result<(), Box<dyn Error>> {
    inputs.until("A running save did not finish", |inputs| !autosave_saving(inputs))?;
    for _ in 0..SAVE_PERIODS {
        let Some(due) = autosave_due(inputs) else { return Ok(()) };
        save_due(inputs, due)?;
    }
    Err("The scheduled saves never landed".into())
}

/// A canvas whose archive holds every change, with its saved bytes, a brush stroke made after
/// it, and the stroke's scheduled save, checked against one autosave window.
fn stroke_after_a_save(
    directory: &std::path::Path,
) -> Result<(Inputs, Vec<u8>, Moment), Box<dyn Error>> {
    let longest = sugarsubstitute_application::workspace_session::AutosavePolicy::default().longest;
    let archive = session_directory(directory).join("input-documents.ssdoc");
    let mut first = Inputs::start(directory)?;
    let image = synced(&first.workflow(sync(None))?, "image")?.clone();
    first.workflow(activate(Some("image"), Some("empty"), "input"))?;
    first.context_until(|document| document["id"] == image["document"]["id"])?;
    first.save_until(|| archive.is_file())?;
    settle_saves(&mut first)?;
    let saved = std::fs::read(&archive)?;
    first.ask("edit.request", Some(json!({"type":"tool", "tool":"brush"})))?;
    first.drag(&[[2.0, 3.0], [6.0, 3.0]])?;
    first.release()?;
    // The stroke's end schedules its save no later than one longest delay after it.
    first.until("The stroke's end scheduled no save", |inputs| autosave_due(inputs).is_some())?;
    let ended = Moment::from_nanos(first.clock.0.load(Ordering::SeqCst));
    let due = autosave_due(&first).ok_or("The stroke's save vanished")?;
    assert!(due <= ended.checked_add(longest)?, "the save waits at most one autosave window");
    Ok((first, saved, due))
}

#[test]
fn a_hard_kill_loses_at_most_one_autosave_window_of_strokes() -> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let (mut first, saved, due) = stroke_after_a_save(directory.path())?;
    // A hard kill now would lose only what this save is about to write.
    assert_eq!(save_due(&mut first, due)?, None, "the stroke's save landed at its deadline");
    assert_ne!(std::fs::read(&archive)?, saved, "the archive holds the stroke");
    first.close()
}

/// A reader holding the archive open, such as a scanner, fails the replacement on Windows; the
/// save is retried after the quiet period and lands once the reader lets go.
#[cfg(windows)]
#[test]
fn a_save_blocked_by_a_reader_of_the_archive_retries_after_the_quiet_period()
-> Result<(), Box<dyn Error>> {
    let quiet = sugarsubstitute_application::workspace_session::AutosavePolicy::default().quiet;
    let directory = anchor()?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let (mut first, saved, due) = stroke_after_a_save(directory.path())?;
    let reader = std::fs::File::open(&archive)?;
    let retry = save_due(&mut first, due)?.ok_or("the save landed past an open reader")?;
    assert_eq!(retry, due.checked_add(quiet)?, "the failed save retries after the quiet period");
    drop(reader);
    assert_eq!(std::fs::read(&archive)?, saved, "the failed save kept the previous archive");
    assert_eq!(save_due(&mut first, retry)?, None, "the retried save landed");
    assert_ne!(std::fs::read(&archive)?, saved, "the archive holds the stroke");
    first.close()
}
/// A surface whose base is a ComfyUI temporary file, which ComfyUI deletes when it starts.
fn temporary_surfaces() -> Value {
    surfaces_on("temp")
}

/// A surface whose base is `preview.png` in ComfyUI's `storage`, with one loaded mask.
fn surfaces_on(storage: &str) -> Value {
    json!([
        {"key":"image", "label":"Preview",
         "base":{"kind":"file", "file":{"filename":"preview.png", "subfolder":"", "type":storage}},
         "masks":[
            {"key":"painted", "label":"Painted", "color":"#ff0000", "opacity":0.5,
             "initial":input_file("mask.png"), "channel":"red"}]}
    ])
}

#[test]
fn a_temporary_base_and_its_masks_restore_after_comfyui_cleared_its_temporary_files()
-> Result<(), Box<dyn Error>> {
    restores_after_its_file_is_gone("temp")
}

#[test]
fn an_output_base_and_its_masks_restore_after_the_output_was_deleted() -> Result<(), Box<dyn Error>>
{
    restores_after_its_file_is_gone("output")
}

/// Author masks over a base in `storage`, restart without its file, and restore everything.
fn restores_after_its_file_is_gone(storage: &str) -> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let output = directory.path().join("canvas-qualification-output");
    rgba(&output.join("preview.png"), 8, 6, |x, y| [200, x as u8 * 20, y as u8 * 30, 255])?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let sync = json!({"type":"sync", "workflow":WORKFLOW, "surfaces":surfaces_on(storage)});
    let mut first = Inputs::start(directory.path())?;
    let result = first.workflow(sync.clone())?;
    let image = synced(&result, "image")?.clone();
    first.workflow(activate(Some("image"), Some("painted"), "input"))?;
    first.context_until(|document| document["id"] == image["document"]["id"])?;
    let targets = json!([{"kind":"composition"}, {"kind":"layer", "layerId":"layer-2"}]);
    let authored =
        first.ask("source.request", Some(capture_command(&image["document"], &targets)))?;
    first.save_until(|| archive.is_file())?;
    first.close()?;
    std::fs::remove_file(output.join("preview.png"))?;

    let mut second = Inputs::start(directory.path())?;
    let result = second.workflow(sync)?;
    assert_eq!(synced(&result, "image")?, &image, "{result}");
    second.context_until(|document| document["id"] == image["document"]["id"])?;
    let restored =
        second.ask("source.request", Some(capture_command(&image["document"], &targets)))?;
    // Pixels and every other field match; a document revision counts edits within one run.
    let without_revision = |value: &Value| -> Value {
        let mut value = value.clone();
        if let Some(snapshots) = value.as_array_mut() {
            snapshots.iter_mut().filter_map(Value::as_object_mut).for_each(|snapshot| {
                snapshot.remove("revision");
            });
        }
        value
    };
    assert_eq!(
        without_revision(&restored["result"]["snapshots"]),
        without_revision(&authored["result"]["snapshots"])
    );
    second.close()
}

#[test]
fn without_a_retained_original_a_temporary_base_cannot_restore_after_comfyui_cleared_it()
-> Result<(), Box<dyn Error>> {
    let directory = anchor()?;
    let output = directory.path().join("canvas-qualification-output");
    rgba(&output.join("preview.png"), 8, 6, |_, _| [200, 10, 10, 255])?;
    let archive = session_directory(directory.path()).join("input-documents.ssdoc");
    let sync = json!({"type":"sync", "workflow":WORKFLOW, "surfaces":temporary_surfaces()});
    let mut first = Inputs::start(directory.path())?;
    first.canvas.surface.retained_bases = None;
    let image = synced(&first.workflow(sync.clone())?, "image")?.clone();
    first.workflow(activate(Some("image"), Some("painted"), "input"))?;
    first.context_until(|document| document["id"] == image["document"]["id"])?;
    first.save_until(|| archive.is_file())?;
    first.close()?;
    std::fs::remove_file(output.join("preview.png"))?;

    let mut second = Inputs::start(directory.path())?;
    let result = second.workflow(sync)?;
    let restored = synced(&result, "image").ok().filter(|surface| !surface["document"].is_null());
    assert!(restored.is_none(), "the archived masks lost their base: {result}");
    second.close()
}

fn capture_command(document: &Value, targets: &Value) -> Value {
    json!({"type":"capture", "document":document, "targets":targets, "maximumSize":0})
}
