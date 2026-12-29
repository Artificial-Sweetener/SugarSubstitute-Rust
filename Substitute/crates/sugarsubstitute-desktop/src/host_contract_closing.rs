// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Decide what a closing native session, or a closing page, does with each queued startup
//! command.
use super::{DesktopStartupCommand, MainIdentity};

/// What a closing native session does with one queued command.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum ClosingAdmission {
    /// Close-owned work still runs.
    Run,
    /// Traffic addressed to the leaving page is dropped: nothing remains to receive it.
    Drop,
    /// Any other command after close began is an owner error.
    Refuse,
}
impl DesktopStartupCommand {
    /// Classify this command once the native session began closing. A message for the page
    /// produced by work that finished or changed as the window closed, such as a workspace save's
    /// outcome or an update check failing, is dropped: the page is leaving.
    pub(crate) const fn while_closing(&self) -> ClosingAdmission {
        match self {
            Self::Close
            | Self::RetireMain { .. }
            | Self::ConfirmMainAbsent(_)
            | Self::ProcessUiChallenge(_) => ClosingAdmission::Run,
            Self::SendPanel(_)
            | Self::SendSession(_)
            | Self::SendSessionMedia(_)
            | Self::SendMemory(_)
            | Self::SendUpdates(_)
            | Self::SendReleaseNotes(_)
            | Self::SendCanvasRenderer(_)
            | Self::SendSessionNotice(_)
            | Self::SendCanvasNative(_)
            | Self::SendCanvasNotification(_)
            | Self::SendSurface(_)
            | Self::SendSurfacePresentation(_) => ClosingAdmission::Drop,
            _ => ClosingAdmission::Refuse,
        }
    }

    /// The navigation a page-bound delivery answers or informs. A reload retires its page while
    /// work for it is still finishing, such as a selected output arriving; once that navigation
    /// is closing or replaced nothing remains to receive the delivery, so it is dropped.
    pub(crate) const fn page_delivery(&self) -> Option<MainIdentity> {
        match self {
            Self::SendPanel(command) => Some(command.identity()),
            Self::SendSession(command) => Some(command.identity()),
            Self::SendSessionMedia(reply) => Some(reply.identity()),
            Self::SendMemory(command) => Some(command.identity()),
            Self::SendUpdates(command) => Some(command.identity()),
            Self::SendReleaseNotes(command) => Some(command.identity()),
            Self::SendCanvasRenderer(command) => Some(command.identity()),
            Self::SendSessionNotice(command) => Some(command.identity()),
            Self::SendCanvasNative(reply) => Some(reply.identity()),
            Self::SendCanvasNotification(notification) => Some(notification.identity()),
            Self::SendSurface(reply) => Some(reply.identity()),
            Self::SendSurfacePresentation(change) => Some(change.identity()),
            Self::CompletePanelIngress(receipt) => Some(receipt.identity()),
            Self::MeasureBrowser(identity) | Self::SetBrowserMemoryTarget { identity, .. } => {
                Some(*identity)
            }
            _ => None,
        }
    }
}

/// Whether a page-bound delivery still has its page: the navigation it is addressed to is the
/// current one and its Main still holds a page. `owner` is the Main lifetime and whether its
/// page is gone, because the window closes or its browser died.
pub(crate) fn page_receives(
    addressed: MainIdentity,
    current: Option<MainIdentity>,
    owner: Option<(MainIdentity, bool)>,
) -> bool {
    current == Some(addressed)
        && owner.is_some_and(|(identity, gone)| identity == addressed && !gone)
}
