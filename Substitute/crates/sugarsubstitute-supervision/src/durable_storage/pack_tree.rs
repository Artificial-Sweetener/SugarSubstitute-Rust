// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Own the file effects on a ComfyUI node-pack folder and on its update transaction.
//!
//! A pack folder is shared with ComfyUI, ComfyUI Manager and the user, so it is never pinned
//! for the lifetime of an update. A junction or symbolic link is the content it leads to:
//! the folder is addressed where it really is, an entry reached through a link is read and
//! replaced where it really is, and removing an entry that is a link removes the link and
//! leaves its content. Writes go to a unique sibling that reaches the disk
//! before it is renamed over the destination, so a power cut leaves the old or the new
//! bytes, never a torn file. The install format decides what to write; this owner only
//! performs it.

use super::invalid;
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
};

const COPY_CHUNK_BYTES: usize = 1024 * 1024;
/// `FILE_FLAG_BACKUP_SEMANTICS`, which lets a folder be opened as a handle.
const BACKUP_SEMANTICS: u32 = 0x0200_0000;

/// How [`PackTree::move_from`] brought a file over.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Transfer {
    /// Renamed on the same drive.
    Moved,
    /// Copied from another drive, then removed there.
    Copied,
}

/// What one name in a pack tree currently is; a link is what it leads to.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum NodeKind {
    /// Nothing exists at the name.
    Missing,
    /// A regular file.
    File,
    /// A plain directory.
    Directory,
    /// A link whose content is gone, or a special file.
    Unusable,
}

/// An exclusive lock on one file of a pack tree, held until dropped.
pub(crate) struct PackLock {
    _file: File,
}

/// A folder whose named children this owner reads and replaces.
#[derive(Clone, Debug)]
pub(crate) struct PackTree {
    root: PathBuf,
}

impl PackTree {
    /// Address one absolute folder where it really is: a folder that is a link is the folder
    /// the link leads to, so its siblings are on its own drive. Nothing is opened yet.
    pub(crate) fn at(root: &Path) -> io::Result<Self> {
        super::files::lexical(root)?;
        let root = if super::files::is_link(root)? {
            super::files::link_target(root)?
        } else {
            root.to_owned()
        };
        Ok(Self { root })
    }

    /// Address a child folder of this tree.
    pub(crate) fn child(&self, relative: &str) -> io::Result<Self> {
        Ok(Self { root: self.path(relative)? })
    }

    fn path(&self, relative: &str) -> io::Result<PathBuf> {
        if relative.is_empty() {
            return Ok(self.root.clone());
        }
        let mut path = self.root.clone();
        for segment in relative.trim_end_matches('/').split('/') {
            if matches!(segment, "" | "." | "..") || segment.contains(['\\', ':']) {
                return Err(invalid("Pack entries must be plain relative names"));
            }
            path.push(segment);
        }
        Ok(path)
    }

    /// Observe the folder itself.
    pub(crate) fn root_kind(&self) -> io::Result<NodeKind> {
        observe(&self.root)
    }

    /// Observe one entry through any link on its way.
    pub(crate) fn kind(&self, relative: &str) -> io::Result<NodeKind> {
        self.path(relative)?;
        let mut current = self.root.clone();
        let mut kind = NodeKind::Directory;
        for segment in relative.split('/').filter(|segment| !segment.is_empty()) {
            current.push(segment);
            kind = observe(&current)?;
            if matches!(kind, NodeKind::Unusable | NodeKind::Missing) {
                return Ok(kind);
            }
        }
        Ok(kind)
    }

    /// Read a regular file of at most `maximum` bytes.
    pub(crate) fn read(&self, relative: &str, maximum: usize) -> io::Result<Vec<u8>> {
        let mut file = self.open_regular(relative)?;
        let limit = u64::try_from(maximum).map_err(io::Error::other)?.saturating_add(1);
        let mut bytes = Vec::new();
        (&mut file).take(limit).read_to_end(&mut bytes)?;
        if bytes.len() > maximum {
            return Err(invalid("Pack file exceeds its read bound"));
        }
        Ok(bytes)
    }

    /// Open a regular file for reading.
    pub(crate) fn open(&self, relative: &str) -> io::Result<File> {
        self.open_regular(relative)
    }

    /// Return the length of a regular file in bytes.
    pub(crate) fn length(&self, relative: &str) -> io::Result<u64> {
        Ok(self.open_regular(relative)?.metadata()?.len())
    }

    /// Take the exclusive lock of the file at `relative`, creating it (and its folders) empty
    /// when absent; `None` while another process holds it. The lock is released when the
    /// returned handle closes. It is a whole-file `LockFileEx` lock, so it also excludes a
    /// process that locks only the file's first byte, as Python's `msvcrt.locking` does.
    pub(crate) fn try_lock(&self, relative: &str) -> io::Result<Option<PackLock>> {
        if let Some((parent, _)) = relative.rsplit_once('/') {
            self.create_directories(parent)?;
        }
        if matches!(self.kind(relative)?, NodeKind::Unusable | NodeKind::Directory) {
            return Err(invalid("A lock file cannot be a folder"));
        }
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.path(relative)?)?;
        match file.try_lock() {
            Ok(()) => Ok(Some(PackLock { _file: file })),
            Err(std::fs::TryLockError::WouldBlock) => Ok(None),
            Err(std::fs::TryLockError::Error(cause)) => Err(cause),
        }
    }

    /// Return the lowercase SHA-256 of a regular file.
    pub(crate) fn sha256(&self, relative: &str) -> io::Result<String> {
        let mut file = self.open_regular(relative)?;
        let mut digest = Sha256::new();
        let mut buffer = vec![0_u8; COPY_CHUNK_BYTES];
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            digest.update(&buffer[..read]);
        }
        Ok(format!("{:x}", digest.finalize()))
    }

    fn open_regular(&self, relative: &str) -> io::Result<File> {
        if self.kind(relative)? != NodeKind::File {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "Pack entry is not a regular file",
            ));
        }
        let file = OpenOptions::new().read(true).share_mode(1).open(self.path(relative)?)?;
        if !file.metadata()?.is_file() {
            return Err(invalid("Pack entry is not a regular file"));
        }
        Ok(file)
    }

    /// Durably replace one file with `bytes`.
    pub(crate) fn write(&self, relative: &str, bytes: &[u8]) -> io::Result<()> {
        self.replace_with(relative, |output| output.write_all(bytes))
    }

    /// Durably copy one regular file of `source` over `relative` in this tree.
    pub(crate) fn copy_from(
        &self,
        relative: &str,
        source: &Self,
        source_relative: &str,
    ) -> io::Result<()> {
        let mut input = source.open_regular(source_relative)?;
        self.replace_with(relative, |output| io::copy(&mut input, output).map(|_| ()))
    }

    /// Move one regular file of `source` over `relative` in this tree. On the same drive it is
    /// renamed, a change of names only: the bytes already reached the disk when they were
    /// written, and [`Self::flush_names`] makes the new names durable for a whole batch. A
    /// source on another drive is copied durably and then removed.
    pub(crate) fn move_from(
        &self,
        relative: &str,
        source: &Self,
        source_relative: &str,
    ) -> io::Result<Transfer> {
        let destination = self.destination(relative)?;
        match self.kind(relative)? {
            NodeKind::Unusable | NodeKind::Directory => {
                return Err(invalid("A pack file cannot replace a folder"));
            }
            NodeKind::File => clear_read_only(&destination)?,
            NodeKind::Missing => {}
        }
        if source.kind(source_relative)? != NodeKind::File {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "Moved entry is not a regular file",
            ));
        }
        match std::fs::rename(source.path(source_relative)?, &destination) {
            Ok(()) => Ok(Transfer::Moved),
            Err(cause) if cause.kind() == io::ErrorKind::CrossesDevices => {
                self.copy_from(relative, source, source_relative)?;
                source.remove_file(source_relative)?;
                Ok(Transfer::Copied)
            }
            Err(cause) => Err(cause),
        }
    }

    /// Make the names changed in this tree durable, once for a whole batch of moves: flushing
    /// the folder commits NTFS's metadata log, which holds every rename before it in order.
    pub(crate) fn flush_names(&self) -> io::Result<()> {
        if self.root_kind()? != NodeKind::Directory {
            return Err(invalid("A pack folder is not a plain folder"));
        }
        OpenOptions::new().write(true).custom_flags(BACKUP_SEMANTICS).open(&self.root)?.sync_all()
    }

    /// Create a new file at `relative` with what `fill` writes to it, without waiting for the
    /// disk: for a folder this owner just created and fills before anything reads it, whose
    /// files are made durable together with [`Self::flush_file`]. A taken name is refused.
    pub(crate) fn create_file(
        &self,
        relative: &str,
        fill: impl FnOnce(&mut File) -> io::Result<()>,
    ) -> io::Result<()> {
        if observe_name(&self.path(relative)?)? != NodeKind::Missing {
            return Err(invalid("A new pack file's name is taken"));
        }
        let path = self.path(relative)?;
        let written = (|| {
            let mut output = OpenOptions::new().write(true).create_new(true).open(&path)?;
            fill(&mut output)
        })();
        if written.is_err() {
            match std::fs::remove_file(&path) {
                Ok(()) => {}
                Err(cause) if cause.kind() == io::ErrorKind::NotFound => {}
                Err(cause) => tracing::warn!(
                    target: "sugarsubstitute::pack_install",
                    operation = "discard_partial",
                    error = %cause,
                    "A partial pack file could not be removed"
                ),
            }
        }
        written
    }

    /// Wait until one regular file's bytes reached the disk.
    pub(crate) fn flush_file(&self, relative: &str) -> io::Result<()> {
        if self.kind(relative)? != NodeKind::File {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "Pack entry is not a regular file",
            ));
        }
        OpenOptions::new().write(true).open(self.path(relative)?)?.sync_all()
    }

    /// Durably replace one file with what `fill` writes to it; a failed fill leaves the
    /// previous file in place.
    pub(crate) fn replace_with(
        &self,
        relative: &str,
        fill: impl FnOnce(&mut File) -> io::Result<()>,
    ) -> io::Result<()> {
        let destination = self.destination(relative)?;
        if matches!(self.kind(relative)?, NodeKind::Unusable | NodeKind::Directory) {
            return Err(invalid("A pack file cannot replace a folder"));
        }
        let name = destination
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| invalid("Pack entry has no name"))?;
        let temporary =
            destination.with_file_name(format!(".{name}.{}.partial", super::staging::identity()?));
        let written = (|| {
            let mut output = OpenOptions::new().write(true).create_new(true).open(&temporary)?;
            fill(&mut output)?;
            output.sync_all()?;
            drop(output);
            if self.kind(relative)? == NodeKind::File {
                clear_read_only(&destination)?;
            }
            std::fs::rename(&temporary, &destination)
        })();
        if written.is_err() {
            match std::fs::remove_file(&temporary) {
                Ok(()) => {}
                Err(cause) if cause.kind() == io::ErrorKind::NotFound => {}
                Err(cause) => {
                    tracing::warn!(
                        target: "sugarsubstitute::pack_install",
                        operation = "discard_partial",
                        error = %cause,
                        "A partial pack file could not be removed"
                    );
                }
            }
        }
        written
    }

    /// Where the file at `relative` really is: the file a link at that name leads to, so a
    /// replacement lands where the user keeps it.
    fn destination(&self, relative: &str) -> io::Result<PathBuf> {
        let path = self.path(relative)?;
        if super::files::is_link(&path)? && std::fs::metadata(&path).is_ok() {
            return std::fs::canonicalize(&path);
        }
        Ok(path)
    }

    /// Remove one file; an absent file is already removed. A link is removed, never followed.
    pub(crate) fn remove_file(&self, relative: &str) -> io::Result<()> {
        let path = self.path(relative)?;
        if super::files::is_link(&path)? {
            return super::files::remove_link(&path);
        }
        match self.kind(relative)? {
            NodeKind::Missing => Ok(()),
            NodeKind::Directory => Err(invalid("A pack file entry is a folder")),
            NodeKind::File | NodeKind::Unusable => {
                clear_read_only(&path)?;
                match std::fs::remove_file(&path) {
                    Err(cause) if cause.kind() == io::ErrorKind::NotFound => Ok(()),
                    other => other,
                }
            }
        }
    }

    /// Create a directory and its missing parents.
    pub(crate) fn create_directories(&self, relative: &str) -> io::Result<()> {
        let mut prefix = String::new();
        for segment in relative.split('/').filter(|segment| !segment.is_empty()) {
            if !prefix.is_empty() {
                prefix.push('/');
            }
            prefix.push_str(segment);
            match self.kind(&prefix)? {
                NodeKind::Directory => {}
                NodeKind::Missing => match std::fs::create_dir(self.path(&prefix)?) {
                    Err(cause) if cause.kind() != io::ErrorKind::AlreadyExists => {
                        return Err(cause);
                    }
                    _ if self.kind(&prefix)? != NodeKind::Directory => {
                        return Err(invalid("A pack folder was replaced while creating it"));
                    }
                    _ => {}
                },
                NodeKind::File | NodeKind::Unusable => {
                    return Err(invalid("A pack folder entry is a file"));
                }
            }
        }
        Ok(())
    }

    /// Create the tree's own folder and its parents.
    pub(crate) fn create(&self) -> io::Result<()> {
        std::fs::create_dir_all(&self.root)
    }

    /// Remove a directory when it is empty; returns whether it was removed.
    pub(crate) fn remove_empty_directory(&self, relative: &str) -> io::Result<bool> {
        if self.kind(relative)? != NodeKind::Directory {
            return Ok(false);
        }
        let path = self.path(relative)?;
        if super::files::is_link(&path)? {
            // The folder a link leads to is the user's; only an owned folder is tidied away.
            return Ok(false);
        }
        if std::fs::read_dir(&path)?.next().is_some() {
            return Ok(false);
        }
        std::fs::remove_dir(path).map(|()| true)
    }

    /// Remove this tree, which its owner created; links inside are removed, never followed.
    pub(crate) fn remove_all(&self) -> io::Result<()> {
        remove_tree(&self.root)
    }
}

/// What `path` is, through any link.
fn observe(path: &Path) -> io::Result<NodeKind> {
    match std::fs::metadata(path) {
        Ok(metadata) => Ok(shape(&metadata)),
        // A link whose content is gone still holds the name.
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => observe_name(path),
        Err(cause) => Err(cause),
    }
}

/// What holds the name `path` itself; a link is reported as unusable content.
fn observe_name(path: &Path) -> io::Result<NodeKind> {
    if super::files::is_link(path)? {
        return Ok(NodeKind::Unusable);
    }
    match std::fs::symlink_metadata(path) {
        Ok(metadata) => Ok(shape(&metadata)),
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => Ok(NodeKind::Missing),
        Err(cause) => Err(cause),
    }
}

fn shape(metadata: &std::fs::Metadata) -> NodeKind {
    if metadata.is_dir() {
        NodeKind::Directory
    } else if metadata.is_file() {
        NodeKind::File
    } else {
        NodeKind::Unusable
    }
}

fn clear_read_only(path: &Path) -> io::Result<()> {
    let metadata = std::fs::symlink_metadata(path)?;
    let mut permissions = metadata.permissions();
    if permissions.readonly() {
        // Windows refuses to replace or delete a read-only file; the pack owns these bytes.
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        std::fs::set_permissions(path, permissions)?;
    }
    Ok(())
}

fn remove_tree(path: &Path) -> io::Result<()> {
    if super::files::is_link(path)? {
        return super::files::remove_link(path);
    }
    match observe(path)? {
        NodeKind::Missing => Ok(()),
        NodeKind::File | NodeKind::Unusable => {
            clear_read_only(path)?;
            std::fs::remove_file(path)
        }
        NodeKind::Directory => {
            for child in std::fs::read_dir(path)? {
                remove_tree(&child?.path())?;
            }
            std::fs::remove_dir(path)
        }
    }
}
