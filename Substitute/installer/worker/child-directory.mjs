// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
/** Choose a working directory Windows can start a child process in. */
import path from 'node:path'

/** Path length, in UTF-16 units, at which Windows refuses a child's working directory. */
export const LEGACY_PATH_UNITS = 260

/**
 * Windows starts no process in a working directory at the legacy path limit, so a deeper
 * folder is replaced by its nearest ancestor that fits. The child still starts inside the
 * same tree; callers pass the paths it works on as absolute arguments.
 */
export function childDirectory(directory, platform = process.platform) {
  if (platform !== 'win32') return directory
  let current = path.win32.resolve(directory)
  while (current.length >= LEGACY_PATH_UNITS) {
    const parent = path.win32.dirname(current)
    if (parent === current) break
    current = parent
  }
  return current
}
