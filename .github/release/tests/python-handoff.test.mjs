// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { test } from 'node:test';
import { offerNativeInstaller } from '../lib/python-handoff.mjs';

test('the final Python release keeps its payload and signs one installer from its own repository', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyId = createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const previous = {
    expires_utc: '2027-01-01T00:00:00Z',
    manifest: {
      app: { filename: 'Python.zip' },
      channel: 'stable',
      schema_version: 2,
      version: '0.28.0',
    },
    metadata_version: 419,
  };
  const signedBytes = (value) =>
    Buffer.from(JSON.stringify(value, Object.keys(keys(value)).sort()));
  function keys(value, found = {}) {
    for (const [key, item] of Object.entries(value)) {
      found[key] = true;
      if (item && typeof item === 'object') keys(item, found);
    }
    return found;
  }
  const envelope = {
    schema_version: 1,
    signed: previous,
    signatures: [
      {
        key_id: keyId,
        signature_base64: sign(null, signedBytes(previous), privateKey).toString('base64'),
      },
    ],
  };
  const name = 'SugarSubstitute-Setup-0.11.1.exe';
  const url =
    'https://github.com/Artificial-Sweetener/SugarSubstitute/releases/download/substitute-v0.11.1/' +
    name;
  const asset = {
    name,
    browser_download_url: url,
    state: 'uploaded',
    size: 123,
    digest: 'sha256:' + 'ab'.repeat(32),
  };
  const release = {
    tag_name: 'substitute-v0.11.1',
    draft: false,
    prerelease: false,
    assets: [asset],
  };
  const offer = (metadata = envelope, input = release) =>
    offerNativeInstaller(
      metadata,
      input,
      '0.28.0',
      '0.11.1',
      pem,
      new Date('2026-11-28T00:00:00Z'),
    );
  const result = offer();
  assert.equal(result.signed.metadata_version, 420);
  const { native_handoff, ...python } = result.signed.manifest;
  assert.deepEqual(python, previous.manifest);
  assert.equal(native_handoff.installer.url, url);
  assert.equal(
    verify(
      null,
      signedBytes(result.signed),
      publicKey,
      Buffer.from(result.signatures[0].signature_base64, 'base64'),
    ),
    true,
  );
  assert.throws(() => offer({ ...envelope, signed: { ...previous, metadata_version: 500 } }));
  for (const changed of [
    { browser_download_url: url.replace('/SugarSubstitute/', '/SugarSubstitute-Rust/') },
    { size: 0 },
    { digest: 'unverified' },
  ]) {
    assert.throws(() => offer(envelope, { ...release, assets: [{ ...asset, ...changed }] }));
  }
  assert.throws(() => offer(envelope, { ...release, assets: [asset, asset] }));
});
