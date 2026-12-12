// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Copy a caller-owned verified session original into independent disposable native source custody.

use super::{
    ComfyOutputFormat, OutputArtifactIdentity, OutputIdentity, OutputTransferError,
    encoded_copy::copy_media,
};
use std::io::{self, Read, Seek};
use sugarsubstitute_contracts::execution::{JobClass, JobContext, Operation};
use sugarsubstitute_supervision::cache::{CacheReader, Namespace, RuntimeCache};

/// Admitted scratch for one bounded retained-original copy, excluding the caller's existing source pin.
pub const RETAINED_ORIGINAL_BYTES: u64 = 512 * 1024;

/// Pin a verified cache hit or stream the supplied original into independent custody.
/// The caller supplies existing authoritative session-reader custody and seeks to the original start first.
/// This operation grants no backend, filesystem-path or process authority and never closes the input loan.
/// Its returned reader and final release belong to the storage worker; the session original stays authoritative.
/// Use a finite InfrastructureOrdinary/Infrastructure job with at least RETAINED_ORIGINAL_BYTES scratch admission.
/// # Errors
/// Preserves context/admission, original read, exact length/digest/format, cache publication and pin failures.
/// Rejected partial copies remain unpublished under the existing cache owner's recovery lifecycle.
pub fn retain_original(
    reader: &mut impl Read,
    format: ComfyOutputFormat,
    expected: OutputArtifactIdentity,
    cache: RuntimeCache,
    now: u64,
    context: &JobContext,
) -> Result<CacheReader<'static>, OutputTransferError> {
    if context.spec().class != JobClass::InfrastructureOrdinary
        || context.spec().operation != Operation::Infrastructure
        || expected.bytes() < format.minimum_bytes()
    {
        return Err(OutputTransferError::invalid("retained_original_context"));
    }
    check(context).map_err(|cause| OutputTransferError::new("retained_original_context", cause))?;
    let _claim = context
        .memory()
        .claim(RETAINED_ORIGINAL_BYTES)
        .map_err(|cause| OutputTransferError::new("retained_original_admission", cause))?;
    if let Some(reader) = cached_original(format, expected, &cache, now, context)? {
        return Ok(reader);
    }
    let identity = OutputIdentity::verified(expected);
    let mut entry = cache
        .fresh(Namespace::ComfyOutputs, identity.key(), expected.bytes(), now, context)
        .map_err(|cause| OutputTransferError::new("retained_original_cache", cause))?;
    entry
        .write_with(format.entry_name(), expected.bytes(), context, |output| {
            copy_media(format, expected.bytes(), Some(expected), output, |bytes| {
                check(context)?;
                reader.read(bytes)
            })
            .map(|_| ())
        })
        .map_err(|cause| OutputTransferError::new("retained_original_body", cause))?;
    check(context).map_err(|cause| OutputTransferError::new("retained_original_context", cause))?;
    entry
        .publish(context)
        .map_err(|cause| OutputTransferError::new("retained_original_publish", cause))?;
    entry
        .into_file_reader(format.entry_name(), context)
        .map_err(|cause| OutputTransferError::new("retained_original_pin", cause))
}

/// Check the owning execution boundary between every finite unit of original I/O.
fn check(context: &JobContext) -> io::Result<()> {
    if context.cancellation_requested() {
        return Err(io::ErrorKind::Interrupted.into());
    }
    if context.deadline().is_none_or(|deadline| context.now() >= deadline) {
        return Err(io::ErrorKind::TimedOut.into());
    }
    Ok(())
}

/// Pin an original only after rechecking its exact length, signature and digest.
/// A corrupt disposable payload is a miss. Its authoritative source can replace it once.
/// # Errors
/// Preserves context, admission and storage ownership failures.
pub fn cached_original(
    format: ComfyOutputFormat,
    expected: OutputArtifactIdentity,
    cache: &RuntimeCache,
    now: u64,
    context: &JobContext,
) -> Result<Option<CacheReader<'static>>, OutputTransferError> {
    read_original(&OutputIdentity::verified(expected), format, expected, cache, now, context)
}

pub(super) fn read_original(
    identity: &OutputIdentity,
    format: ComfyOutputFormat,
    expected: OutputArtifactIdentity,
    cache: &RuntimeCache,
    now: u64,
    context: &JobContext,
) -> Result<Option<CacheReader<'static>>, OutputTransferError> {
    if context.spec().class != JobClass::InfrastructureOrdinary
        || context.spec().operation != Operation::Infrastructure
        || expected.bytes() < format.minimum_bytes()
    {
        return Err(OutputTransferError::invalid("original_cache_context"));
    }
    let _claim = context
        .memory()
        .claim(RETAINED_ORIGINAL_BYTES)
        .map_err(|cause| OutputTransferError::new("original_cache_admission", cause))?;
    let Some(entry) = cache
        .clone()
        .find(Namespace::ComfyOutputs, identity.key(), now, context)
        .map_err(|cause| OutputTransferError::new("original_lookup", cause))?
    else {
        return Ok(None);
    };
    if entry.reserved_bytes() != expected.bytes() {
        return Ok(None);
    }
    let result = (|| -> io::Result<_> {
        let mut reader = entry.into_file_reader(format.entry_name(), context)?;
        copy_media(format, expected.bytes(), Some(expected), &mut io::sink(), |buffer| {
            check(context)?;
            reader.read(buffer)
        })?;
        reader.rewind()?;
        Ok(reader)
    })();
    check(context).map_err(|cause| OutputTransferError::new("original_cache_context", cause))?;
    match result {
        Ok(reader) => {
            tracing::debug!(
                operation = "comfy_output_reused",
                encoded_bytes = expected.bytes(),
                "Authenticated cached original"
            );
            Ok(Some(reader))
        }
        Err(cause)
            if matches!(
                cause.kind(),
                io::ErrorKind::InvalidData | io::ErrorKind::NotFound | io::ErrorKind::UnexpectedEof
            ) =>
        {
            Ok(None)
        }
        Err(cause) => Err(OutputTransferError::new("original_read", cause)),
    }
}
