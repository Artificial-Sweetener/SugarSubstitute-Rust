// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
/** Shared producing-side bounds and exact native package inventory encoding. */
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { artifactDirectory } from './release/artifact-files.mjs'

import { inventoryFrom } from './package-format.mjs'
import spec from './package-v1.json' with { type: 'json' }

export async function writeInventory(output, release, files) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(release)) throw new Error('Invalid release identity')
  const ordered = [...files].sort((left, right) => left.path.localeCompare(right.path, 'en'))
  const manifest = Buffer.from(JSON.stringify({ schema_version: spec.schema, release_id: release, files: ordered }))
  inventoryFrom(manifest, true)
  await artifactDirectory(output)
  await fs.writeFile(path.join(output, 'setup-manifest.json'), manifest, { flag: 'wx' })
  return createHash('sha256').update(manifest).digest('hex')
}
