// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Borrow the existing pinned ancestry while retaining only the next native directory handle.
use super::*;

/// One descendant pin whose type keeps its preceding directory chain borrowed until retirement.
pub(crate) struct Child<'a> {
    directory: Directory,
    _parent: &'a Directory,
}
impl std::ops::Deref for Child<'_> {
    type Target = Directory;
    fn deref(&self) -> &Self::Target {
        &self.directory
    }
}
impl Directory {
    /// Descend one validated component while borrowing the already pinned ancestry.
    /// This prevents recursive inventory from reopening every ancestor at every depth.
    /// A child that is a link is the folder it names, resolved and pinned on its own; cleanup
    /// asks [`Directory::links_elsewhere`] first and removes such a name instead of entering it.
    pub(crate) fn child(&self, leaf: &str) -> io::Result<Child<'_>> {
        relative(leaf)?;
        if leaf.contains('/') {
            return Err(invalid("Directory child must be one component"));
        }
        let path = self.path.join(leaf);
        lexical(&path)?;
        let directory = match open_component(&path, false, &mut |path| std::fs::create_dir(path))? {
            Opened::Held(pin) => Directory { path, _pins: vec![pin] },
            Opened::Link => Directory::open(&path, false)?,
        };
        Ok(Child { directory, _parent: self })
    }
}
