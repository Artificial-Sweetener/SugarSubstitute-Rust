// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Remember which connected tuple of an attempt already has a qualified backend peer.
//!
//! Qualifying a peer reads the system's whole TCP owner table. An attempt sends every request on
//! one kept-alive connection, so the peer of that tuple is qualified when the tuple is first seen
//! and confirmed once more before the attempt's results are committed. A request that arrives on
//! another tuple is qualified afresh.
use sugarsubstitute_supervision::backend_listener::ConnectedLoopback;

/// The connection whose peer the current attempt has qualified, if any.
#[derive(Default)]
pub(in crate::readiness_transport) struct QualifiedConnection(Option<ConnectedLoopback>);

impl QualifiedConnection {
    /// Qualify `connection` unless it is the tuple this attempt already qualified.
    /// # Errors
    /// Returns the qualifier's refusal; the tuple then stays unqualified.
    pub(super) fn ensure<E>(
        &mut self,
        connection: ConnectedLoopback,
        qualify: impl FnOnce(ConnectedLoopback) -> Result<(), E>,
    ) -> Result<(), E> {
        if self.0 == Some(connection) {
            return Ok(());
        }
        self.0 = None;
        qualify(connection)?;
        self.0 = Some(connection);
        Ok(())
    }

    /// The tuple this attempt qualified, which its end must confirm.
    pub(super) fn current(&self) -> Option<ConnectedLoopback> {
        self.0
    }

    /// Forget the tuple when its connection is replaced or closed.
    pub(in crate::readiness_transport) fn forget(&mut self) {
        self.0 = None;
    }
}

#[cfg(test)]
mod tests {
    use super::QualifiedConnection;
    use sugarsubstitute_supervision::backend_listener::ConnectedLoopback;

    fn tuple(client: u16) -> ConnectedLoopback {
        ConnectedLoopback { client_port: client, server_port: 8188 }
    }

    fn count(qualified: &mut QualifiedConnection, client: u16, calls: &mut u32) {
        let outcome: Result<(), ()> = qualified.ensure(tuple(client), |_| {
            *calls += 1;
            Ok(())
        });
        assert!(outcome.is_ok());
    }

    #[test]
    fn every_request_of_one_connection_shares_one_qualification() {
        let (mut qualified, mut calls) = (QualifiedConnection::default(), 0);
        for _ in 0..64 {
            count(&mut qualified, 50_000, &mut calls);
        }
        assert_eq!(calls, 1);
        assert_eq!(qualified.current(), Some(tuple(50_000)));
    }

    #[test]
    fn another_connection_is_qualified_afresh() {
        let (mut qualified, mut calls) = (QualifiedConnection::default(), 0);
        count(&mut qualified, 50_000, &mut calls);
        count(&mut qualified, 50_001, &mut calls);
        qualified.forget();
        count(&mut qualified, 50_001, &mut calls);
        assert_eq!(calls, 3);
    }

    #[test]
    fn a_refused_peer_leaves_the_connection_unqualified() {
        let mut qualified = QualifiedConnection::default();
        assert_eq!(qualified.ensure(tuple(50_000), |_| Err("refused")), Err("refused"));
        assert_eq!(qualified.current(), None);
        let mut calls = 0;
        count(&mut qualified, 50_000, &mut calls);
        assert_eq!(calls, 1);
    }
}
