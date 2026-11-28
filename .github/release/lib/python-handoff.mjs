// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repository = 'Artificial-Sweetener/SugarSubstitute';
const versionPattern = /^(0|[1-9]\d{0,9})(\.(0|[1-9]\d{0,9})){2}$/;

/** Use the signed JSON encoding understood by installed Python launchers. */
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

/** Extend the exact authenticated final Python release; old clients still see its original payload. */
export function offerNativeInstaller(
  previous,
  release,
  pythonVersion,
  nativeVersion,
  privatePem,
  now,
) {
  if (!versionPattern.test(pythonVersion) || !versionPattern.test(nativeVersion)) {
    throw new Error('Invalid release version.');
  }
  const privateKey = createPrivateKey(privatePem);
  if (privateKey.asymmetricKeyType !== 'ed25519')
    throw new Error('Expected the Python release signing key.');
  const key = createPublicKey(privateKey);
  const keyId = createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest('hex');
  const { signed } = previous;
  if (
    previous.schema_version !== 1 ||
    !previous.signatures.some(
      (s) =>
        s.key_id === keyId &&
        verify(
          null,
          Buffer.from(canonical(signed)),
          key,
          Buffer.from(s.signature_base64, 'base64'),
        ),
    )
  )
    throw new Error('The signing key does not authenticate the existing Python release.');
  if (
    signed.manifest.version !== pythonVersion ||
    signed.manifest.channel !== 'stable' ||
    signed.manifest.schema_version !== 2 ||
    !Number.isSafeInteger(signed.metadata_version) ||
    signed.metadata_version < 1 ||
    !Number.isSafeInteger(signed.metadata_version + 1)
  ) {
    throw new Error('Expected the signed final stable Python release.');
  }
  const tag = 'substitute-v' + nativeVersion;
  const filename = 'SugarSubstitute-Setup-' + nativeVersion + '.exe';
  const url = 'https://github.com/' + repository + '/releases/download/' + tag + '/' + filename;
  const matches = release.assets.filter((asset) => asset.name === filename);
  const asset = matches[0];
  if (
    release.tag_name !== tag ||
    release.draft !== false ||
    release.prerelease !== false ||
    matches.length !== 1 ||
    asset.browser_download_url !== url ||
    asset.state !== 'uploaded' ||
    !Number.isSafeInteger(asset.size) ||
    asset.size < 1 ||
    asset.size > 8 * 1024 ** 3 ||
    !/^sha256:[0-9a-f]{64}$/.test(asset.digest)
  ) {
    throw new Error('Rust installer has no verified release asset identity.');
  }
  const manifest = {
    ...signed.manifest,
    native_handoff: {
      protocol: 1,
      platform: 'windows_x64',
      version: nativeVersion,
      installer: { filename, url, size_bytes: asset.size, sha256: asset.digest.slice(7) },
    },
  };
  const next = {
    expires_utc: new Date(now.getTime() + 180 * 86400000).toISOString().replace('.000Z', 'Z'),
    manifest,
    metadata_version: signed.metadata_version + 1,
  };
  return {
    schema_version: 1,
    signatures: [
      {
        key_id: keyId,
        signature_base64: sign(null, Buffer.from(canonical(next)), privateKey).toString('base64'),
      },
    ],
    signed: next,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [previous, release, pythonVersion, nativeVersion, output] = process.argv.slice(2);
  const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
  const offer = offerNativeInstaller(
    json(previous),
    json(release),
    pythonVersion,
    nativeVersion,
    process.env.SUGAR_SUBSTITUTE_RELEASE_SIGNING_KEY,
    new Date(),
  );
  writeFileSync(output, JSON.stringify(offer) + '\n', { flag: 'wx' });
}
