// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A ComfyUI that drops one connection is asked again; the connection's end says nothing about it.
//!
//! Every case talks real HTTP to a loopback server that closes its socket at one exact point after
//! the peer of that connection was already qualified.
use super::{harness::Wake, *};
use std::sync::Condvar;
use sugarsubstitute_contracts::execution::ScopeSpec;
use sugarsubstitute_execution::{
    ExecutionOwner,
    clock_fixture::ManualClock,
    http_fixture::{Exchange, Server},
};
use sugarsubstitute_supervision::installed_frontend::{
    FRONTEND_SOURCE_BYTES, FRONTEND_SOURCE_CLOSE_BYTES, boundary_fixture,
};

const STATS: &str = r#"{"system":{"os":"win32","ram_total":68719476736,"ram_free":40000000000,"comfyui_version":"0.29.0","required_frontend_version":"1.47.11","installed_templates_version":"1.0.0","required_templates_version":"1.0.0","comfy_package_versions":[{"name":"comfyui-frontend-package","installed":"1.47.11","required":"1.47.11"}],"python_version":"3.12.0","pytorch_version":"2.9.0","embedded_python":false,"deploy_environment":"local","argv":["unowned.py"]},"devices":[]}"#;
const EXTENSIONS: &str = r#"["/extensions/SugarCubes/main.js"]"#;

/// The port the server listens on and whether it has closed every socket.
#[derive(Default)]
struct Served {
    state: Mutex<(Option<u16>, bool)>,
    changed: Condvar,
}
impl Served {
    fn listening(&self, port: u16) {
        lock(&self.state).0 = Some(port);
        self.changed.notify_all();
    }
    fn ended(&self) {
        lock(&self.state).1 = true;
        self.changed.notify_all();
    }
    fn wait<T>(&self, ready: impl Fn(&(Option<u16>, bool)) -> Option<T>) -> T {
        let mut state = lock(&self.state);
        loop {
            if let Some(value) = ready(&state) {
                return value;
            }
            state = self.changed.wait(state).unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }
}
/// The production transport, holding the peer's confirmation until the server closed its sockets.
struct ClosedBeforeConfirm(Arc<Served>);
impl HttpPort for ClosedBeforeConfirm {
    fn begin(
        &self,
        state: &mut Transaction,
        port: u16,
        context: &JobContext,
    ) -> Result<(), ReadinessTransportError> {
        super::super::super::native::SystemPort.begin(state, port, context)
    }
    fn get(
        &self,
        state: &mut Transaction,
        input: &ReadinessProbeInput,
        endpoint: super::super::super::probe::Endpoint<'_>,
        context: &JobContext,
        consume: &mut dyn FnMut(&[u8]) -> Result<(), ReadinessTransportError>,
    ) -> Result<(), ReadinessTransportError> {
        super::super::super::native::SystemPort.get(state, input, endpoint, context, consume)
    }
    fn confirm(
        &self,
        state: &mut Transaction,
        input: &ReadinessProbeInput,
        context: &JobContext,
    ) -> Result<(), ReadinessTransportError> {
        self.0.wait(|(_, ended)| ended.then_some(()));
        super::super::super::native::SystemPort.confirm(state, input, context)
    }
    fn close(
        &self,
        state: &mut Transaction,
        context: &JobContext,
    ) -> Result<(), ReadinessTransportError> {
        super::super::super::native::SystemPort.close(state, context)
    }
}
fn reply(path: &str, media: &str, body: &str) -> Exchange {
    let length = body.len();
    Exchange {
        path: path.into(),
        range: None,
        response: format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {media}\r\nContent-Length: {length}\r\n\r\n{body}"
        )
        .into_bytes(),
        await_client_close: true,
        cancel_client: None,
    }
}
/// Every request of one complete check of a two-file installation.
fn complete_check() -> Vec<Exchange> {
    let metadata = || {
        [
            reply("/api/system_stats", "application/json", STATS),
            reply("/api/extensions", "application/json", EXTENSIONS),
        ]
    };
    let index = reply("/index.html", "text/html", "fixture index");
    metadata().into_iter().chain([index]).chain(metadata()).collect()
}
/// Run one real check against `script` and return what it ended with.
fn check(script: Vec<Exchange>) -> Result<ReadinessTransportError, Box<dyn Error>> {
    let wake = Arc::new(Wake::default());
    let executor = ExecutionOwner::new(ManualClock::new(), wake.clone())?;
    let client = executor.client();
    let scope = client.create_scope(ScopeSpec { id: ScopeId::new(1)?, deadline: None }, None)?;
    let until = client.now()?.checked_add(Duration::from_secs(20))?;
    let spec = |id, class, reservation_bytes| -> Result<JobSpec, Box<dyn Error>> {
        Ok(JobSpec {
            id: JobId::new(id)?,
            operation: Operation::Readiness,
            class,
            deadline: Some(until),
            reservation_bytes,
            replacement: None,
        })
    };
    let served = Arc::new(Served::default());
    let serving = served.clone();
    let mut server = client.submit_async(
        &scope,
        spec(1, JobClass::IoLifecycle, 8 * 1024 * 1024)?,
        move |context| async move {
            let server = Server::bind(script, &context)?;
            serving.listening(server.port()?);
            let outcome = server.run(context).await;
            serving.ended();
            outcome
        },
    )?;
    let port = served.wait(|(port, _)| *port);
    let mut source = boundary_fixture::owner()?;
    source.submit_inspection(
        &client,
        &scope,
        spec(2, JobClass::InfrastructureLifecycle, FRONTEND_SOURCE_BYTES)?,
    )?;
    let lease = wake.until(&client, || Ok(source.take_inspection()?))?;
    let mut owner = ReadinessProbeOwner::new(ReadinessProbeInput::attached(lease, port)?);
    owner.port = Arc::new(ClosedBeforeConfirm(served));
    owner.submit_attempt(
        &client,
        &scope,
        spec(3, JobClass::InfrastructureLifecycle, READINESS_TRANSPORT_BYTES)?,
    )?;
    let failure = wake.until(&client, || match owner.take_readiness() {
        Err(cause) => Ok(Some(cause)),
        Ok(Some(_)) => Err("The check passed over a dropped connection".into()),
        Ok(None) => Ok(None),
    })?;
    assert!(
        lock(&owner.shared.transaction).as_ref().is_some_and(|state| state.value.peer.is_some()),
        "the connection was dropped before its peer was known: {}",
        failure.stage()
    );
    let mut closing = owner.submit_close(
        &client,
        &scope,
        spec(4, JobClass::InfrastructureLifecycle, READINESS_CLOSE_BYTES)?,
    )?;
    let closed = wake.until(&client, || Ok(closing.try_take_completion()))?;
    assert!(matches!(closed.outcome, JobOutcome::Success(())));
    let mut retiring = source.submit_close(
        &client,
        &scope,
        spec(5, JobClass::InfrastructureLifecycle, FRONTEND_SOURCE_CLOSE_BYTES)?,
    )?;
    let retired = wake.until(&client, || Ok(retiring.try_take_completion()))?;
    assert!(matches!(retired.outcome, JobOutcome::Success(())));
    let server = wake.until(&client, || Ok(server.try_take_completion()))?;
    assert!(matches!(server.outcome, JobOutcome::Success(())));
    Ok(failure)
}
fn assert_asked_again(script: Vec<Exchange>) -> TestResult {
    let failure = check(script)?;
    assert_eq!(
        failure.retry_disposition(),
        ProbeRetryDisposition::TransientConnectionUnavailable,
        "{}: {:?}",
        failure.stage(),
        failure.source().map(ToString::to_string)
    );
    Ok(())
}
#[test]
fn a_connection_that_ended_before_its_peer_was_confirmed_is_asked_again() -> TestResult {
    let mut script = complete_check();
    script.last_mut().ok_or("Empty script")?.await_client_close = false;
    assert_asked_again(script)
}
#[test]
fn a_connection_that_ended_in_the_middle_of_a_file_is_asked_again() -> TestResult {
    let mut script = complete_check();
    script.truncate(3);
    let file = script.last_mut().ok_or("Empty script")?;
    file.response.truncate(file.response.len() - 5);
    file.await_client_close = false;
    assert_asked_again(script)
}
#[test]
fn a_connection_that_ended_before_an_answer_is_asked_again() -> TestResult {
    let mut script = complete_check();
    script.truncate(3);
    let file = script.last_mut().ok_or("Empty script")?;
    file.response.clear();
    file.await_client_close = false;
    assert_asked_again(script)
}
