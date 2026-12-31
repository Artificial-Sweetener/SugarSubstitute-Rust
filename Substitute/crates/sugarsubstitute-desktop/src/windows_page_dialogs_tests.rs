// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Decline hidden dialogs that answer as Windows' own do, measured on the real ones: a file
//! dialog ends when it is closed, and a question with only Yes and No ends on a button alone.
use super::*;
use std::cell::RefCell;
use windows::Win32::UI::{
    Input::KeyboardAndMouse::EnableWindow,
    WindowsAndMessaging::{
        CreateDialogIndirectParamW, CreateWindowExW, DLGTEMPLATE, DestroyWindow, DispatchMessageW,
        IDCANCEL, IsWindow, MSG, PM_REMOVE, PeekMessageW, WINDOW_EX_STYLE, WINDOW_STYLE,
        WM_COMMAND, WS_POPUP,
    },
};
use windows::core::w;

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// A dialog template without controls, aligned as Windows requires.
#[repr(C, align(4))]
struct Template([u16; 12]);

thread_local! {
    /// The dialogs that offer only Yes and No.
    static QUESTIONS: RefCell<Vec<isize>> = const { RefCell::new(Vec::new()) };
    /// What each dialog was told: its handle, the message and its value.
    static TOLD: RefCell<Vec<(isize, u32, usize)>> = const { RefCell::new(Vec::new()) };
}

unsafe extern "system" fn answer(dialog: HWND, message: u32, value: WPARAM, _: LPARAM) -> isize {
    let button = TDM_CLICK_BUTTON.0.unsigned_abs();
    if message != WM_COMMAND && message != button {
        return 0;
    }
    let key = dialog.0 as isize;
    TOLD.with_borrow_mut(|told| told.push((key, message, value.0)));
    let question = QUESTIONS.with_borrow(|questions| questions.contains(&key));
    let declined = if question {
        message == button && value.0 == IDNO.0.unsigned_abs() as usize
    } else {
        message == WM_COMMAND && value.0 == IDCANCEL.0.unsigned_abs() as usize
    };
    if declined {
        // SAFETY: The dialog and its owner belong to this thread.
        unsafe {
            if let Some(owner) = owner(dialog) {
                let _ = EnableWindow(owner, true);
            }
            let _ = DestroyWindow(dialog);
        }
    }
    1
}

/// A hidden modal dialog in front of `over`.
fn dialog(over: HWND, question: bool) -> Result<HWND, Box<dyn std::error::Error>> {
    let mut template = Template([0; 12]);
    template.0[1] = u16::try_from(WS_POPUP.0 >> 16)?;
    // SAFETY: The aligned template outlives the call; the dialog stays on this thread.
    let created = unsafe {
        let _ = EnableWindow(over, false);
        CreateDialogIndirectParamW(
            None,
            (&raw const template).cast::<DLGTEMPLATE>(),
            Some(over),
            Some(answer),
            LPARAM(0),
        )?
    };
    if question {
        QUESTIONS.with_borrow_mut(|questions| questions.push(created.0 as isize));
    }
    Ok(created)
}

/// A hidden window that is no dialog, over `owner` when one is given.
fn window(owner: Option<HWND>) -> Result<HWND, Box<dyn std::error::Error>> {
    // SAFETY: A hidden window of this thread, without activation.
    Ok(unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            w!("STATIC"),
            w!(""),
            WINDOW_STYLE(WS_POPUP.0),
            0,
            0,
            1,
            1,
            owner,
            None,
            None,
            None,
        )?
    })
}

fn deliver() {
    let mut message = MSG::default();
    // SAFETY: Bounded dispatch of this thread's own queued messages.
    while unsafe { PeekMessageW(&raw mut message, None, 0, 0, PM_REMOVE) }.as_bool() {
        // SAFETY: The message was just taken from this thread's queue.
        unsafe { DispatchMessageW(&raw const message) };
    }
}

fn open(hwnd: HWND) -> bool {
    // SAFETY: A plain query.
    unsafe { IsWindow(Some(hwnd)) }.as_bool()
}

fn told(hwnd: HWND) -> Vec<(u32, usize)> {
    let key = hwnd.0 as isize;
    TOLD.with_borrow(|told| {
        told.iter()
            .filter(|(to, ..)| *to == key)
            .map(|(_, message, value)| (*message, *value))
            .collect()
    })
}

#[test]
fn a_leaving_window_declines_the_question_and_then_the_dialog_that_asked_it() -> TestResult {
    let main = window(None)?;
    let file = dialog(main, false)?;
    let question = dialog(file, true)?;
    let mut dialogs = PageDialogs::default();
    dialogs.decline_front(main);
    deliver();
    assert!(!open(question), "the question ends on its No button");
    assert!(open(file));
    assert!(told(file).is_empty(), "a dialog behind a question is not told anything");
    dialogs.decline_front(main);
    deliver();
    assert!(!open(file));
    assert_eq!(
        told(file),
        [(WM_COMMAND, IDCANCEL.0.unsigned_abs() as usize)],
        "a file dialog reads a button click as another request"
    );
    // SAFETY: The window belongs to this thread.
    assert!(unsafe { IsWindowEnabled(main) }.as_bool());
    dialogs.decline_front(main);
    deliver();
    assert!(open(main));
    // SAFETY: The window belongs to this thread.
    unsafe { DestroyWindow(main)? };
    Ok(())
}

#[test]
fn only_the_dialogs_of_the_leaving_window_are_declined() -> TestResult {
    let (main, elsewhere) = (window(None)?, window(None)?);
    let report = window(Some(main))?;
    let foreign = dialog(elsewhere, false)?;
    let exported = dialog(report, false)?;
    PageDialogs::default().decline_front(main);
    deliver();
    assert!(open(foreign), "another window's dialog stays");
    assert!(open(exported), "the dialog of a report over the window stays");
    assert!(open(report), "a window that is no dialog stays");
    for hwnd in [foreign, exported, report, elsewhere, main] {
        // SAFETY: Each window belongs to this thread.
        unsafe { DestroyWindow(hwnd)? };
    }
    Ok(())
}

#[test]
fn a_dialog_that_stays_is_asked_once() -> TestResult {
    let main = window(None)?;
    let kept = dialog(main, true)?;
    let mut dialogs = PageDialogs::default();
    for _ in 0..3 {
        dialogs.decline_front(main);
        deliver();
    }
    assert!(open(kept));
    assert_eq!(told(kept).len(), 1);
    for hwnd in [kept, main] {
        // SAFETY: Each window belongs to this thread.
        unsafe { DestroyWindow(hwnd)? };
    }
    Ok(())
}
