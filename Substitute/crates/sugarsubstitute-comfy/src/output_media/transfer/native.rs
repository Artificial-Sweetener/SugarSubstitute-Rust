// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Stream bounded original encoded media from the exact connected Comfy peer into retained cache custody.

use super::*;
use crate::output_media::{OutputIdentity, cached_original, encoded_copy::copy_media};
use std::io;
use sugarsubstitute_supervision::{backend_listener::ConnectedLoopback, cache::Namespace};

/// Connections one output may take. A connection can end while nothing is wrong with the output or
/// its backend, so the output is asked for again; a backend that ends every one fails it.
const CONNECTIONS: usize = 3;

pub(super) fn fetch(
    state: &mut State,
    transfer: &ComfyOutputTransfer,
    cache: RuntimeCache,
    now: u64,
    context: &JobContext,
    resident: Option<&sugarsubstitute_contracts::execution::MemoryLease>,
) -> Result<CacheReader<'static>, OutputTransferError> {
    let identity = if let Some(expected) = transfer.expected {
        if let Some(hit) =
            cached_original(transfer.target.format(), expected, &cache, now, context)?
        {
            return Ok(hit);
        }
        OutputIdentity::verified(expected)
    } else if let Some(live) = &transfer.live {
        if let Some(expected) = live.expected()
            && expected.bytes() <= transfer.maximum
            && let Some(hit) = crate::output_media::retained::read_original(
                &live.key,
                transfer.target.format(),
                expected,
                &cache,
                now,
                context,
            )?
        {
            return Ok(hit);
        }
        live.key.clone()
    } else {
        OutputIdentity::live(transfer.origin, transfer.peer, &transfer.target, "")
    };
    state.claim = Some(
        context
            .memory()
            .claim(RETAINED_BYTES)
            .map_err(|cause| OutputTransferError::new("output_admission", cause))?,
    );
    state.workspace = Some(
        TcpOwnerWorkspace::for_output(context)
            .map_err(|cause| OutputTransferError::new("output_tcp_workspace", cause))?,
    );
    for _ in 1..CONNECTIONS {
        match receive(state, transfer, &identity, &cache, now, context, resident) {
            Err(cause) if cause.connection_ended => {
                tracing::info!(
                    operation = "comfy_output_asked_again",
                    cause = %cause,
                    "The connection ended before the output arrived"
                );
                state
                    .http
                    .close()
                    .map_err(|cause| OutputTransferError::new("output_http_close", cause))?;
            }
            outcome => return outcome,
        }
    }
    receive(state, transfer, &identity, &cache, now, context, resident)
}

/// Ask the backend for the whole output on one new connection and publish what arrived.
fn receive(
    state: &mut State,
    transfer: &ComfyOutputTransfer,
    identity: &OutputIdentity,
    cache: &RuntimeCache,
    now: u64,
    context: &JobContext,
    resident: Option<&sugarsubstitute_contracts::execution::MemoryLease>,
) -> Result<CacheReader<'static>, OutputTransferError> {
    let port = transfer.origin.port().get();
    state
        .http
        .connect_loopback(port, context)
        .map_err(|cause| OutputTransferError::new("output_connection", cause))?;
    state
        .http
        .request_loopback(transfer.target.as_str(), context)
        .map_err(|cause| OutputTransferError::new("output_request", cause))?;
    state
        .http
        .send_loopback(context)
        .map_err(|cause| OutputTransferError::request("output_send", cause))?;
    state
        .http
        .receive(context)
        .map_err(|cause| OutputTransferError::request("output_receive", cause))?;
    let before = connection(state, port, context)?;
    qualify(state, before, transfer.peer, context)?;
    let response = state
        .http
        .response(context)
        .map_err(|cause| OutputTransferError::new("output_response", cause))?;
    if response.status != 200 {
        return Err(OutputTransferError::new(
            "output_status",
            io::Error::other(format!("Comfy returned HTTP {}", response.status)),
        ));
    }
    let format = transfer.target.format();
    let length = crate::readiness_transport::headers::parse_media_length(
        &response.headers,
        format,
        transfer.maximum,
    )
    .map_err(|cause| OutputTransferError::new("output_headers", cause))?;
    if transfer.expected.is_some_and(|expected| expected.bytes() != length) {
        return Err(OutputTransferError::invalid("output_identity_length"));
    }
    let mut entry = cache
        .clone()
        .fresh(Namespace::ComfyOutputs, identity.key(), length, now, context)
        .map_err(|cause| OutputTransferError::new("output_cache_admission", cause))?;
    let mut observed = None;
    let mut missing = length;
    let mut connection_ended = false;
    entry
        .write_with(format.entry_name(), length, context, |output| {
            observed = Some(copy_media(format, length, transfer.expected, output, |buffer| {
                let count = state.http.read(buffer, context).map_err(|cause| {
                    connection_ended = cause.connection_ended();
                    io::Error::other(cause)
                })?;
                connection_ended = count == 0 && missing > 0;
                missing = missing.saturating_sub(count as u64);
                Ok(count)
            })?);
            Ok(())
        })
        .map_err(|cause| OutputTransferError {
            connection_ended,
            ..OutputTransferError::new("output_body", cause)
        })?;
    let after = connection(state, port, context)?;
    if after != before {
        return Err(OutputTransferError::invalid("output_connection_changed"));
    }
    qualify(state, after, transfer.peer, context)?;
    let reader = entry
        .publish(context)
        .map_err(|cause| OutputTransferError::new("output_publish", cause))?
        .into_file_reader(format.entry_name(), context)
        .map_err(|cause| OutputTransferError::new("output_pin", cause))?;
    if let (Some(live), Some(observed), Some(resident)) = (&transfer.live, observed, resident) {
        live.record(observed, resident);
    }
    tracing::info!(
        operation = "comfy_output_acquired",
        peer_process_id = transfer.peer.process_id.get(),
        encoded_bytes = length,
        encoded_format = ?format,
        "Selected Comfy output acquired from the verified peer"
    );
    Ok(reader)
}

fn connection(
    state: &mut State,
    port: u16,
    context: &JobContext,
) -> Result<ConnectedLoopback, OutputTransferError> {
    let (client, server) = state
        .http
        .loopback_tuple(port, context)
        .map_err(|cause| OutputTransferError::new("output_connected_tuple", cause))?;
    ConnectedLoopback::new(client, server)
        .map_err(|cause| OutputTransferError::new("output_connected_tuple", cause))
}

fn qualify(
    state: &mut State,
    connection: ConnectedLoopback,
    expected: BackendPeer,
    context: &JobContext,
) -> Result<(), OutputTransferError> {
    let workspace = state
        .workspace
        .as_mut()
        .ok_or_else(|| OutputTransferError::invalid("output_tcp_workspace"))?;
    let actual =
        state.listener.qualify_connection(connection, workspace, context).map_err(|cause| {
            OutputTransferError {
                connection_ended: cause.connection_ended(),
                ..OutputTransferError::new("output_peer", cause)
            }
        })?;
    if !matches_peer(actual.process_id(), actual.creation_time_100ns(), expected) {
        return Err(OutputTransferError::invalid("output_peer_changed"));
    }
    Ok(())
}

pub(super) fn matches_peer(pid: u32, birth: u64, expected: BackendPeer) -> bool {
    pid == expected.process_id.get() && birth == expected.creation_time_100ns.get()
}
