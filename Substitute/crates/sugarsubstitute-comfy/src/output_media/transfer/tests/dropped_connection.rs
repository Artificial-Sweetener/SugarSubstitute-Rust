// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! An output whose connection ends before it arrived is asked for again on a new connection.
use super::{
    native_http::{PNG, Wake, bound, exchange, fetched, qualified_peer, start_server, take},
    *,
};
use std::{io, sync::Arc, time::Duration};
use sugarsubstitute_contracts::execution::{
    ExecutionPort, JobClass, JobId, JobOutcome, JobSpec, Operation, OwnedJob, ScopeId, ScopeSpec,
};
use sugarsubstitute_execution::{
    ExecutionOwner, clock_fixture::ManualClock, http_fixture::Exchange,
};
use sugarsubstitute_supervision::cache::CachePolicy;

const PATH: &str = "/api/view?filename=image.png&subfolder=&type=output";

/// The complete picture, or only its first `sent` bytes before the server closes the connection.
fn reply(sent: Option<usize>) -> Exchange {
    let mut reply = exchange(PATH, "image/png", PNG);
    if let Some(sent) = sent {
        let head = reply.response.len() - PNG.len();
        reply.response.truncate(if sent == 0 { 0 } else { head + sent });
        reply.await_client_close = false;
    }
    reply
}
/// Ask one server that gives `replies` in order for the picture.
fn ask(replies: Vec<Exchange>) -> Result<io::Result<Vec<u8>>, Box<dyn Error>> {
    let directory = tempfile::tempdir()?;
    let anchor = directory.path().to_path_buf();
    let wake = Arc::new(Wake::default());
    let owner = ExecutionOwner::new(ManualClock::new(), wake.clone())?;
    let client = owner.client();
    let scope =
        Arc::new(client.create_scope(ScopeSpec { id: ScopeId::new(1)?, deadline: None }, None)?);
    let (serving, admitted) = (scope.clone(), client.clone());
    let mut job = client.submit_blocking(
        &scope,
        JobSpec {
            id: JobId::new(1)?,
            operation: Operation::Infrastructure,
            class: JobClass::InfrastructureOrdinary,
            deadline: Some(client.now()?.checked_add(Duration::from_secs(20))?),
            reservation_bytes: 2 * OUTPUT_TRANSFER_BYTES,
            replacement: None,
        },
        move |context| -> io::Result<_> {
            let qualify = vec![exchange("/qualify", "application/octet-stream", b"q")];
            let (identity, port) = start_server(&admitted, &serving, &context, qualify, 2)?;
            let peer = qualified_peer(port, &context)?;
            let (server, port) = start_server(&admitted, &serving, &context, replies, 3)?;
            let cache = RuntimeCache::open(&anchor, CachePolicy::default(), &context)?;
            let transfer = bound(port, "image.png", peer)?;
            let outcome = fetched(&transfer, &cache, &context);
            assert!(transfer.settled());
            Ok((outcome, [identity, server]))
        },
    )?;
    let JobOutcome::Success((outcome, mut servers)) = take(&client, &wake, &mut job)?.outcome
    else {
        return Err("The transfer job did not finish".into());
    };
    servers.iter().for_each(OwnedJob::cancel);
    for server in &mut servers {
        match take(&client, &wake, server)?.outcome {
            JobOutcome::Success(()) | JobOutcome::Cancelled => {}
            _ => return Err(format!("Unexpected requests; the fetch gave {outcome:?}").into()),
        }
    }
    Ok(outcome)
}
#[test]
fn an_output_arrives_although_its_connection_ended_before_an_answer_or_in_the_middle()
-> Result<(), Box<dyn Error>> {
    for dropped in [vec![0], vec![20], vec![20, 0]] {
        let replies = dropped.iter().map(|sent| reply(Some(*sent))).chain([reply(None)]).collect();
        assert_eq!(ask(replies)?.map_err(|cause| format!("{dropped:?}: {cause}"))?, PNG);
    }
    Ok(())
}
#[test]
fn a_backend_that_ends_every_connection_fails_the_output() -> Result<(), Box<dyn Error>> {
    let cause = ask(vec![reply(Some(0)), reply(Some(20)), reply(Some(0))])?
        .err()
        .ok_or("The output arrived over ended connections")?;
    let cause = cause
        .get_ref()
        .and_then(|cause| cause.downcast_ref::<OutputTransferError>())
        .ok_or("The original failure was lost")?;
    assert_eq!((cause.stage, cause.connection_ended), ("output_receive", true));
    Ok(())
}
