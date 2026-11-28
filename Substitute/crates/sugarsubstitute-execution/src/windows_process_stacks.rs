// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read every thread's call stack of a process that stopped responding, before it is ended.
//!
//! The custody watchdog ends a coordinator that stopped answering it. What that coordinator was
//! doing is lost with it unless its threads are read first: each thread is suspended only while
//! its registers are read, its stack is walked with DbgHelp, and its frames are named from the
//! symbols beside this executable, the application's own release. Nothing is written to the
//! process. The result is bounded text, one block per thread, for the user's report.
use std::{fmt::Write as _, path::Path};
use windows::{
    Win32::{
        Foundation::{CloseHandle, FILETIME, HANDLE},
        System::{
            Diagnostics::{
                Debug::{
                    ADDRESS_MODE, CONTEXT, CONTEXT_FULL_AMD64, GetThreadContext, IMAGEHLP_LINEW64,
                    IMAGEHLP_MODULEW64, STACKFRAME64, SYMBOL_INFOW, SYMOPT_DEFERRED_LOADS,
                    SYMOPT_LOAD_LINES, SYMOPT_UNDNAME, StackWalk64, SymCleanup, SymFromAddrW,
                    SymFunctionTableAccess64, SymGetLineFromAddrW64, SymGetModuleBase64,
                    SymGetModuleInfoW64, SymInitializeW, SymSetOptions,
                },
                ToolHelp::{
                    CreateToolhelp32Snapshot, TH32CS_SNAPTHREAD, THREADENTRY32, Thread32First,
                    Thread32Next,
                },
            },
            SystemInformation::IMAGE_FILE_MACHINE_AMD64,
            Threading::{
                GetCurrentThreadId, GetProcessTimes, OpenProcess, OpenThread,
                PROCESS_QUERY_INFORMATION, PROCESS_VM_READ, ResumeThread, SuspendThread,
                THREAD_GET_CONTEXT, THREAD_QUERY_INFORMATION, THREAD_SUSPEND_RESUME,
            },
        },
    },
    core::PCWSTR,
};

/// Most threads read.
const THREADS: usize = 64;
/// Most frames walked per thread.
const FRAMES: usize = 48;
/// Most bytes of text produced.
const TEXT_BYTES: usize = 32 * 1024;
/// Longest symbol name read.
const NAME_UNITS: usize = 512;

/// Every thread's call stack of process `pid`, created at `creation` (100 ns units), named from
/// the symbols in `symbols`. `None` when the process is gone or is not that process any more.
pub(crate) fn thread_stacks(pid: u32, creation: u64, symbols: &Path) -> Option<String> {
    let process = Handle(
        // SAFETY: Opens a new handle for reading only; it is closed by `Handle` on every path.
        unsafe { OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid) }.ok()?,
    );
    if created(process.0)? != creation {
        return None;
    }
    let search: Vec<u16> = symbols.as_os_str().encode_wide_nul();
    // SAFETY: DbgHelp keeps its own copy of the search path; the process handle outlives the
    // session, which `SymCleanup` ends below.
    unsafe {
        SymSetOptions(SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS | SYMOPT_LOAD_LINES);
        SymInitializeW(process.0, PCWSTR(search.as_ptr()), true).ok()?;
    }
    // The calling thread cannot read itself: suspending it would never return.
    // SAFETY: Reads this thread's own id.
    let own = (pid == std::process::id()).then(|| unsafe { GetCurrentThreadId() });
    let mut text = String::new();
    for thread in threads(pid).into_iter().filter(|id| Some(*id) != own).take(THREADS) {
        if text.len() >= TEXT_BYTES {
            let _ = writeln!(text, "[further threads left out]");
            break;
        }
        let _ = writeln!(text, "thread {thread}");
        match walk(process.0, thread) {
            Ok(frames) if !frames.is_empty() => {
                for frame in frames {
                    let _ = writeln!(text, "  {frame}");
                }
            }
            Ok(_) => {
                let _ = writeln!(text, "  [no frames]");
            }
            Err(step) => {
                let _ = writeln!(text, "  [not read: {step}]");
            }
        }
    }
    // SAFETY: Ends the session `SymInitializeW` began on this same handle.
    let _ = unsafe { SymCleanup(process.0) };
    text.truncate(floor_char_boundary(&text, TEXT_BYTES));
    Some(text)
}

/// A thread context record at the alignment GetThreadContext requires.
#[repr(C, align(16))]
struct Aligned(CONTEXT);

/// A handle closed when dropped.
struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: Each `Handle` owns one handle opened in this module and closes it once.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// The process's creation time, which tells it apart from a later process given the same id.
fn created(process: HANDLE) -> Option<u64> {
    let (mut creation, mut exit, mut kernel, mut user) =
        (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    // SAFETY: All outputs are owned locals; the handle is open for query.
    unsafe { GetProcessTimes(process, &mut creation, &mut exit, &mut kernel, &mut user) }.ok()?;
    Some((u64::from(creation.dwHighDateTime) << 32) | u64::from(creation.dwLowDateTime))
}

/// The ids of the process's threads.
fn threads(pid: u32) -> Vec<u32> {
    let mut found = Vec::new();
    // SAFETY: The snapshot handle is closed by `Handle`; entries are owned locals.
    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) }) else {
        return found;
    };
    let snapshot = Handle(snapshot);
    let mut entry = THREADENTRY32 {
        dwSize: u32::try_from(size_of::<THREADENTRY32>()).unwrap_or(u32::MAX),
        ..Default::default()
    };
    // SAFETY: `entry` is an owned, sized output the snapshot fills in turn.
    let mut more = unsafe { Thread32First(snapshot.0, &mut entry) }.is_ok();
    while more {
        if entry.th32OwnerProcessID == pid {
            found.push(entry.th32ThreadID);
        }
        // SAFETY: As above.
        more = unsafe { Thread32Next(snapshot.0, &mut entry) }.is_ok();
    }
    found
}

/// One thread's frames, read while it is suspended and named after it resumes; the step that\n/// failed otherwise.
fn walk(process: HANDLE, id: u32) -> Result<Vec<String>, String> {
    let access = THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT | THREAD_QUERY_INFORMATION;
    // SAFETY: Opens a new handle closed by `Handle` on every path.
    let thread =
        Handle(unsafe { OpenThread(access, false, id) }.map_err(|cause| format!("open: {cause}"))?);
    // GetThreadContext needs a 16-byte aligned record, which the binding's type does not declare.
    let mut aligned = Aligned(CONTEXT { ContextFlags: CONTEXT_FULL_AMD64, ..Default::default() });
    let context = &mut aligned.0;
    // SAFETY: The thread runs again whatever the read returns; `context` is an owned, aligned
    // output.
    let read = unsafe {
        if SuspendThread(thread.0) == u32::MAX {
            return Err(format!("suspend: {}", std::io::Error::last_os_error()));
        }
        let read = GetThreadContext(thread.0, context);
        ResumeThread(thread.0);
        read
    };
    read.map_err(|cause| format!("context: {cause}"))?;
    let flat = ADDRESS_MODE(3);
    let mut frame = STACKFRAME64::default();
    frame.AddrPC.Offset = context.Rip;
    frame.AddrPC.Mode = flat;
    frame.AddrStack.Offset = context.Rsp;
    frame.AddrStack.Mode = flat;
    frame.AddrFrame.Offset = context.Rbp;
    frame.AddrFrame.Mode = flat;
    let mut frames = Vec::new();
    while frames.len() < FRAMES {
        // SAFETY: `frame` and `context` are owned and outlive the call; the walk reads the
        // suspended-then-resumed thread's stack memory through the open process handle, which a
        // running thread can change underneath it: a torn stack ends the walk early, never
        // anything worse.
        let walked = unsafe {
            StackWalk64(
                u32::from(IMAGE_FILE_MACHINE_AMD64.0),
                process,
                thread.0,
                &mut frame,
                std::ptr::from_mut(context).cast(),
                None,
                Some(table_access),
                Some(module_base),
                None,
            )
        };
        if !walked.as_bool() || frame.AddrPC.Offset == 0 {
            break;
        }
        frames.push(name(process, frame.AddrPC.Offset));
    }
    Ok(frames)
}

/// DbgHelp's own unwind-table lookup, as the plain function pointer the walk takes.
unsafe extern "system" fn table_access(process: HANDLE, base: u64) -> *mut core::ffi::c_void {
    // SAFETY: Forwards DbgHelp's own call with its own arguments.
    unsafe { SymFunctionTableAccess64(process, base) }
}

/// DbgHelp's own module-base lookup, as the plain function pointer the walk takes.
unsafe extern "system" fn module_base(process: HANDLE, address: u64) -> u64 {
    // SAFETY: Forwards DbgHelp's own call with its own arguments.
    unsafe { SymGetModuleBase64(process, address) }
}

/// `module!function (file:line)` for one address, as much of it as the symbols name.
fn name(process: HANDLE, address: u64) -> String {
    let mut module = IMAGEHLP_MODULEW64 {
        SizeOfStruct: u32::try_from(size_of::<IMAGEHLP_MODULEW64>()).unwrap_or(u32::MAX),
        ..Default::default()
    };
    // SAFETY: `module` is an owned, sized output.
    let module_name = if unsafe { SymGetModuleInfoW64(process, address, &mut module) }.is_ok() {
        wide(&module.ModuleName)
    } else {
        "?".to_owned()
    };
    // SYMBOL_INFOW ends in a one-unit name array; the buffer behind it holds the rest.
    let mut buffer = vec![0u64; (size_of::<SYMBOL_INFOW>() + NAME_UNITS * 2).div_ceil(8)];
    let symbol = buffer.as_mut_ptr().cast::<SYMBOL_INFOW>();
    let mut displacement = 0u64;
    // SAFETY: `buffer` is aligned, zeroed and large enough for the header and `NAME_UNITS`
    // name units; DbgHelp writes at most `MaxNameLen` of them.
    let function = unsafe {
        (*symbol).SizeOfStruct = u32::try_from(size_of::<SYMBOL_INFOW>()).unwrap_or(u32::MAX);
        (*symbol).MaxNameLen = u32::try_from(NAME_UNITS).unwrap_or(0);
        if SymFromAddrW(process, address, Some(&mut displacement), symbol).is_ok() {
            let length = ((*symbol).NameLen as usize).min(NAME_UNITS);
            let units =
                std::slice::from_raw_parts((&raw const (*symbol).Name).cast::<u16>(), length);
            Some(String::from_utf16_lossy(units))
        } else {
            None
        }
    };
    let mut line = IMAGEHLP_LINEW64 {
        SizeOfStruct: u32::try_from(size_of::<IMAGEHLP_LINEW64>()).unwrap_or(u32::MAX),
        ..Default::default()
    };
    let mut column = 0u32;
    // SAFETY: `line` is an owned, sized output; its file name points into DbgHelp's own storage
    // and is copied before the next DbgHelp call.
    let source = unsafe {
        if SymGetLineFromAddrW64(process, address, &mut column, &mut line).is_ok()
            && !line.FileName.is_null()
        {
            line.FileName.to_string().ok().map(|file| format!(" ({file}:{})", line.LineNumber))
        } else {
            None
        }
    };
    match function {
        Some(function) => format!("{module_name}!{function}{}", source.unwrap_or_default()),
        None => format!("{module_name}+0x{:x}", address.wrapping_sub(module.BaseOfImage)),
    }
}

fn wide(units: &[u16]) -> String {
    let end = units.iter().position(|&unit| unit == 0).unwrap_or(units.len());
    String::from_utf16_lossy(&units[..end])
}

fn floor_char_boundary(text: &str, index: usize) -> usize {
    let mut index = index.min(text.len());
    while !text.is_char_boundary(index) {
        index -= 1;
    }
    index
}

trait WideNul {
    fn encode_wide_nul(&self) -> Vec<u16>;
}
impl WideNul for std::ffi::OsStr {
    fn encode_wide_nul(&self) -> Vec<u16> {
        use std::os::windows::ffi::OsStrExt;
        self.encode_wide().chain(std::iter::once(0)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The stacks of a live process read whole: every thread named, frames named from the
    /// symbols beside the executable, and nothing for a process that is not the one asked for.
    #[test]
    fn a_live_processs_threads_are_read_and_named() {
        let pid = std::process::id();
        let symbols = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_path_buf))
            .unwrap_or_default();
        // SAFETY: The current-process pseudo handle needs no closing.
        let creation =
            created(unsafe { windows::Win32::System::Threading::GetCurrentProcess() }).unwrap_or(0);
        assert_ne!(creation, 0, "creation time unread");
        let text = thread_stacks(pid, creation, &symbols).unwrap_or_default();
        assert!(text.contains("thread "), "{text}");
        assert!(text.contains('!'), "no frame was named: {text}");
        assert!(text.len() <= TEXT_BYTES);
        assert_eq!(thread_stacks(pid, creation.wrapping_add(1), &symbols), None);
    }
}
