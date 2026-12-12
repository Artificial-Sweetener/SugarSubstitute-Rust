// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Own the single Launch body grammar for frames and startup views.
mod decode;
mod encode;
mod profile;
use super::{
    EntryLaunchRequest, EntryLaunchRequestView, EntryTransportError, Reader, Writer, raw_windows,
};
pub(crate) use decode::decode;
pub(crate) use encode::{encode, encoded_length};
pub(crate) use profile::{profile_length, project_profile};
use sugarsubstitute_contracts::coordinator_entry::MAX_LAUNCH_BODY_BYTES as MAX_BODY_BYTES;
