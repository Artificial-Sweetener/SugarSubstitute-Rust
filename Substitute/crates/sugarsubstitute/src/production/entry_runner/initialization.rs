// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Start headless coordination and its owned asynchronous entry preparation.
use super::*;
impl<C: EntryActivation> EntryRunner<C> {
    /// Start the sole execution owner and its cleanup scope without configuration or native admission.
    pub(super) fn initialize_execution(
        &mut self,
        wake: Arc<dyn CompletionWake>,
    ) -> Result<(), Box<dyn Error>> {
        if self.execution.is_some() || self.closing {
            return Err("Production execution cannot start twice or after close".into());
        }
        self.execution = Some(Self::execution_owner(self.clock.clone(), wake)?);
        let client = self.execution.as_ref().ok_or("Production execution missing")?.client();
        self.client = Some(client.clone());
        self.cleanup = Some(
            client.create_scope(ScopeSpec { id: self.scopes.allocate()?, deadline: None }, None)?,
        );
        Ok(())
    }
    /// Fund one independent frontend refresh alongside the settled launch data.
    /// The current managed backend retains its source and readiness proof until the
    /// replacement has its own verified source and probe, even after a restart.
    /// # Errors
    /// Preserves runtime and thread creation failures from the execution owner.
    pub(super) fn execution_owner(
        clock: Arc<dyn sugarsubstitute_contracts::execution::Clock>,
        wake: Arc<dyn CompletionWake>,
    ) -> Result<ExecutionOwner, Box<dyn Error>> {
        use sugarsubstitute_comfy::readiness_transport::{
            READINESS_CLOSE_BYTES, READINESS_TRANSPORT_BYTES,
        };
        use sugarsubstitute_supervision::{
            installed_frontend::{FRONTEND_SOURCE_BYTES, FRONTEND_SOURCE_CLOSE_BYTES},
            setup_storage::LAUNCH_DATA_LIFETIME_BYTES,
        };
        const REFRESH_BYTES: u64 = FRONTEND_SOURCE_BYTES
            + READINESS_TRANSPORT_BYTES
            + FRONTEND_SOURCE_CLOSE_BYTES
            + READINESS_CLOSE_BYTES;
        Ok(ExecutionOwner::with_additional_memory(
            clock,
            wake,
            LAUNCH_DATA_LIFETIME_BYTES + REFRESH_BYTES,
        )?)
    }
    /// Begin the original setup budget and actual entry pipeline without waiting for a presentation round trip.
    pub(in crate::production) fn begin_entry(&mut self) -> Result<(), Box<dyn Error>> {
        if self.original.is_some() || self.closing || self.execution.is_none() {
            return Err("Production entry cannot start twice or after close".into());
        }
        let client = self.client()?.clone();
        let anchor = (self.native_now)();
        let original = EntrySetupBudget::new(client.now()?)?;
        self.original = Some(original);
        self.setup_deadline = Some(
            anchor
                .checked_add(EntrySetupBudget::DURATION)
                .ok_or("Production setup deadline overflow")?,
        );
        self.source = Some(
            client.create_scope(ScopeSpec { id: self.scopes.allocate()?, deadline: None }, None)?,
        );
        self.finite = Some(
            client.create_scope(ScopeSpec { id: self.scopes.allocate()?, deadline: None }, None)?,
        );
        self.native = Some(client.create_native_scope(
            ScopeSpec { id: self.scopes.allocate()?, deadline: None },
            None,
        )?);
        let command = self.command.take().ok_or("Production command consumed")?;
        self.bootstrap = Some(EntryBootstrap::new(
            command.options,
            command.installation,
            command.diagnostics,
            self.executable.clone(),
            original,
        )?);
        self.authority = Some(CoordinatorAuthority::new(original, command.launch_selection)?);
        let source = self.source.take().ok_or("Original source scope missing")?;
        self.bootstrap
            .as_mut()
            .ok_or("Production bootstrap missing")?
            .start(&client, source, &self.jobs)?;
        Ok(())
    }
}
