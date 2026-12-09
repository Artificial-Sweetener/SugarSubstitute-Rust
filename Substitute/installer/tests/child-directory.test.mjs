// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { childDirectory, LEGACY_PATH_UNITS } from '../worker/child-directory.mjs'

const deep = (root, levels) =>
  Array.from({ length: levels }, (_, index) => `a-folder-name-that-is-fifty-characters-long-000000${index + 1}`)
    .reduce((folder, name) => path.win32.join(folder, name), root)

test('a working directory below the legacy limit is kept', () => {
  assert.equal(childDirectory('E:\\ComfyUI', 'win32'), 'E:\\ComfyUI')
  const longest = `E:\\${'a'.repeat(LEGACY_PATH_UNITS - 4)}`
  assert.equal(longest.length, LEGACY_PATH_UNITS - 1)
  assert.equal(childDirectory(longest, 'win32'), longest)
})

test('a deep working directory becomes its nearest ancestor that fits', () => {
  const folder = path.win32.join(deep('E:\\Install', 6), 'ComfyUI')
  const chosen = childDirectory(folder, 'win32')
  assert.ok(folder.length >= LEGACY_PATH_UNITS)
  assert.ok(chosen.length < LEGACY_PATH_UNITS)
  assert.ok(folder.startsWith(`${chosen}\\`))
  const next = folder.slice(chosen.length + 1).split('\\')[0]
  assert.ok(path.win32.join(chosen, next).length >= LEGACY_PATH_UNITS)
})

test('a path at the limit with no shorter ancestor stops at the drive root', () => {
  assert.equal(childDirectory(`E:\\${'a'.repeat(300)}`, 'win32'), 'E:\\')
})

test('other platforms keep the working directory', () => {
  const folder = `/${'a/'.repeat(200)}comfy`
  assert.equal(childDirectory(folder, 'linux'), folder)
})

test('a child process starts for a folder deeper than the legacy limit', { skip: process.platform !== 'win32' }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'substitute-child-directory-'))
  try {
    const folder = deep(root, 6)
    await fs.mkdir(folder, { recursive: true })
    assert.ok(folder.length >= LEGACY_PATH_UNITS)
    // The child exits zero only when it runs inside the deep folder's own tree.
    const inside = `process.exit(${JSON.stringify(folder.toLowerCase())}.startsWith(process.cwd().toLowerCase() + ${JSON.stringify(path.sep)}) ? 0 : 3)`
    await promisify(execFile)(process.execPath, ['-e', inside], {
      cwd: childDirectory(folder), windowsHide: true,
    })
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
