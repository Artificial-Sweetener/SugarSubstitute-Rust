// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
/** Version-one distribution inventory and sealed byte envelope. */
import spec from './package-v1.json' with { type: 'json' }

export const packageLimit = spec.packageBytes
export const footerBytes = spec.footerBytes

/** Apply the Windows component rules on every build host. */
function packagePath(value, areas) {
  if (typeof value !== 'string' || !value.isWellFormed() || Buffer.byteLength(value) > spec.pathBytes || !areas.some(area => value.startsWith(area + '/')) || /[:\\\p{Cc}<>"|?*]/u.test(value)) return false
  return value.split('/').every(part => {
    const stem = part.split('.')[0].replace(/ +$/, '').toUpperCase()
    return part && part !== '.' && part !== '..' && part.length <= spec.partUnits && !/[. ]$/.test(part) &&
      !/^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/.test(stem)
  })
}


/** Legacy Electron packages are readable for repair. New distributions ship Node. */
export function inventoryFrom(manifest, writing = false) {
  if (manifest.length > spec.manifestBytes) throw new Error('Package manifest exceeds its native bound')
  const value = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(manifest))
  const { files, release_id: release, schema_version: schema } = value
  if (Object.keys(value).length !== 3 || schema !== spec.schema || typeof release !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(release) || !Array.isArray(files) || !files.length || files.length > spec.files) {
    throw new Error('Invalid installer inventory')
  }
  const areas = writing ? spec.areas : spec.areas.concat(spec.legacyReadAreas)
  const names = new Set()
  let expanded = 0
  for (const file of files) {
    if (Object.keys(file).length !== 3 || !packagePath(file.path, areas) || typeof file.sha256 !== 'string' ||
        !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > spec.fileBytes ||
        !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('Invalid package entry')
    expanded += file.bytes
    const name = file.path.toLowerCase()
    if (names.has(name)) throw new Error('Package inventory is ambiguous')
    names.add(name)
  }
  if (expanded > spec.expandedBytes) throw new Error('Expanded package exceeds its native bound')
  for (const name of names) {
    for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) {
      if (names.has(name.slice(0, i))) throw new Error('Package inventory is ambiguous')
    }
  }
  return value
}

/** Only the gzip member, inventory and footer count toward the signed target limit. */
export function packageFooter(compressed, inventory) {
  if (!Number.isSafeInteger(compressed) || compressed <= 0 || !Number.isSafeInteger(inventory) ||
      inventory <= 0 || inventory > spec.manifestBytes || compressed + inventory + footerBytes > packageLimit) {
    throw new Error('The sealed package footer is invalid')
  }
  const footer = Buffer.alloc(footerBytes)
  footer.writeBigUInt64LE(BigInt(compressed))
  footer.writeBigUInt64LE(BigInt(inventory), 8)
  footer.write(spec.magic, 16)
  return footer
}

/** Inspect the bare archive on the caller's handle, leaving authentication to the caller. */
export async function barePackage(handle, size) {
  if (size < footerBytes || size > packageLimit) throw new Error('The sealed package has no footer or is oversized')
  const footer = Buffer.alloc(footerBytes)
  const tail = await handle.read(footer, 0, footerBytes, size - footerBytes)
  const compressed = Number(footer.readBigUInt64LE())
  const inventory = Number(footer.readBigUInt64LE(8))
  if (tail.bytesRead !== footerBytes || compressed + inventory + footerBytes !== size ||
      !packageFooter(compressed, inventory).equals(footer)) throw new Error('The sealed package footer is invalid')
  const manifest = Buffer.alloc(inventory)
  const result = await handle.read(manifest, 0, inventory, compressed)
  if (result.bytesRead !== inventory) throw new Error('Truncated inventory')
  inventoryFrom(manifest)
  return { compressed, manifest, footer }
}
