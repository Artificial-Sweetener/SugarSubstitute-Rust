// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener

//! Creation is outstanding only after all synchronous preparation succeeds.

use super::Result;

pub(super) fn optional<T>(result: windows::core::Result<T>) -> Result<Option<T>> {
  match result {
    Ok(value) => Ok(Some(value)),
    Err(cause) if cause.code() == windows::Win32::Foundation::E_NOINTERFACE => Ok(None),
    Err(cause) => Err(cause.into()),
  }
}

/// The record that one native completion is outstanding.
pub(super) trait Armed {
  /// Withdraw the record: the creation call was refused, so no completion will come.
  fn disarm(self);
}
impl Armed for () {
  fn disarm(self) {}
}

/// WebView2 completes a creation call only when the call itself succeeds. A refused call leaves
/// nothing outstanding, so retirement never waits for its completion.
pub(super) fn submit<T, A: Armed>(
  prepare: impl FnOnce() -> Result<T>,
  arm: impl FnOnce() -> Result<A>,
  dispatch: impl FnOnce(T) -> Result<()>,
) -> Result<()> {
  let prepared = prepare()?;
  let armed = arm()?;
  dispatch(prepared).inspect_err(|_| armed.disarm())
}
