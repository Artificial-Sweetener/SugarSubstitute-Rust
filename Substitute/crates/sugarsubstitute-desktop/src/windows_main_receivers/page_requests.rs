// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Answer the page's own requests to the browser: the context menu it opens and the
//! permissions it asks for.

use super::*;
use sugarsubstitute_contracts::configuration::LoopbackOrigin;

/// Remove the inspection rows from one browser menu, then the separators they leave stranded.
pub(super) fn hide_inspection(
    items: &ICoreWebView2ContextMenuItemCollection,
) -> windows::core::Result<()> {
    let mut count = 0;
    // SAFETY: The live menu collection belongs to this callback's event arguments.
    unsafe { items.Count(&mut count) }?;
    let mut rows = Vec::with_capacity(count as usize);
    for index in 0..count {
        // SAFETY: As above; every index is below the collection's own count.
        let item = unsafe { items.GetValueAtIndex(index) }?;
        let mut name = PWSTR::null();
        // SAFETY: The getter writes an owned CoTaskMem string adopted before inspection.
        let status = unsafe { item.Name(&mut name) };
        let name = NativeString(name);
        status?;
        let text = if name.0.is_null() {
            String::new()
        } else {
            // SAFETY: A successful getter left an owned NUL-terminated string, checked non-null.
            unsafe { name.0.to_string() }.unwrap_or_default()
        };
        let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
        // SAFETY: As above.
        unsafe { item.Kind(&mut kind) }?;
        rows.push(crate::main_navigation::BrowserMenuRow {
            name: text,
            separator: kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR,
        });
    }
    let removed = crate::main_navigation::browser_menu_removals(&rows);
    tracing::info!(operation = "browser_context_menu",
        names = ?rows.iter().map(|row| row.name.as_str()).collect::<Vec<_>>(),
        removed = removed.len(), "Browser menu trimmed");
    for index in removed.into_iter().rev() {
        // SAFETY: Indices are removed from the end, so each stays within the shrinking collection.
        unsafe { items.RemoveValueAtIndex(index as u32) }?;
    }
    Ok(())
}

/// Answer one permission request by the application's permission rule, saving nothing.
pub(super) fn answer_permission(
    args: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PermissionRequestedEventArgs,
    origin: LoopbackOrigin,
) -> windows::core::Result<()> {
    use crate::main_navigation::{PermissionRequest, admits_permission};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW, ICoreWebView2PermissionRequestedEventArgs3,
    };
    let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
    let mut pointer = PWSTR::null();
    let mut user_initiated = windows::core::BOOL::default();
    // SAFETY: WebView2 owns `args` for this callback; each getter writes only its out value.
    unsafe {
        args.PermissionKind(&mut kind)?;
        args.Uri(&mut pointer)?;
        args.IsUserInitiated(&mut user_initiated)?;
    }
    let returned = NativeString(pointer);
    // SAFETY: WebView2 returned a NUL-terminated string that `returned` frees afterwards.
    let uri = unsafe { returned.0.to_string() }.unwrap_or_default();
    let request = if kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
        PermissionRequest::ClipboardRead
    } else {
        PermissionRequest::Other
    };
    let allowed = admits_permission(origin, request, &uri, user_initiated.as_bool());
    if let Ok(saving) = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>() {
        // SAFETY: A setter on the same live arguments.
        unsafe { saving.SetSavesInProfile(false)? };
    }
    tracing::info!(
        operation = "browser_permission_answered",
        clipboard = request == PermissionRequest::ClipboardRead,
        allowed,
        "Answered a page permission request"
    );
    let answer = if allowed {
        COREWEBVIEW2_PERMISSION_STATE_ALLOW
    } else {
        COREWEBVIEW2_PERMISSION_STATE_DENY
    };
    // SAFETY: A setter on the same live arguments.
    unsafe { args.SetState(answer) }
}

/// Clear a clipboard-read refusal an older build let WebView2 save in the profile, so the page
/// is asked again. Failure leaves the saved answer and is logged; nothing else depends on it.
pub(super) fn clear_saved_clipboard_refusal(core: &ICoreWebView2, origin: LoopbackOrigin) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ, COREWEBVIEW2_PERMISSION_STATE_DEFAULT,
        ICoreWebView2_13, ICoreWebView2Profile4,
    };
    let page = crate::main_navigation::root_url(origin);
    let wide: Vec<u16> = page.trim_end_matches('/').encode_utf16().chain(Some(0)).collect();
    let result = core
        .cast::<ICoreWebView2_13>()
        // SAFETY: A getter on the live core.
        .and_then(|core| unsafe { core.Profile() })
        .and_then(|profile| profile.cast::<ICoreWebView2Profile4>())
        // SAFETY: `wide` is NUL-terminated and outlives the call; WebView2 copies the origin.
        .and_then(|profile| unsafe {
            profile.SetPermissionState(
                COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
                windows::core::PCWSTR(wide.as_ptr()),
                COREWEBVIEW2_PERMISSION_STATE_DEFAULT,
                None,
            )
        });
    if let Err(cause) = result {
        tracing::warn!(operation = "clear_saved_clipboard_refusal", cause = %cause,
            "A saved clipboard refusal could not be cleared");
    }
}
