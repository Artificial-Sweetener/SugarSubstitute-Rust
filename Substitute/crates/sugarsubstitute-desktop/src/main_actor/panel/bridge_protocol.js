// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
// Match transport custody to the shared canvas protocol; payloads remain native-owned.
// What the host serves and declares travels in its host description, never on the bridge.
(admission => {
  const host = 'ai.artificialsweetener.sugarsubstitute';
  const lane = (value, direction) => {
    if (typeof value.protocol !== 'string' || !Number.isSafeInteger(value.version) ||
        !Object.hasOwn(admission, value.protocol)) return false;
    const types = admission[value.protocol][value.version]?.[direction];
    return types?.includes(value.type) === true;
  };
  function acceptsReply(type, value) {
    const expected = type.startsWith('surface.preview.') ? 'surface.reply' :
      type.replace(/[^.]+$/, 'reply');
    return value.type === expected || value.type === 'error.reply' ||
      expected === 'surface.viewport.reply' && value.type === 'surface.reply' &&
      ['stale', 'cancelled', 'unavailable', 'error'].includes(value.status);
  }
  const replyVersion = value => value.protocol === 'sugarcubes.canvas' && value.version === 4 ?
    3 : value.version;
  const policy = Object.freeze({
    host,
    session(search) {
      const query = new URLSearchParams(search);
      const session = query.get('sc-panel-session');
      if (query.getAll('sc-panel-host').length !== 1 || query.get('sc-panel-host') !== host ||
          query.getAll('sc-panel-session').length !== 1 || !session ||
          !/^[a-zA-Z0-9-]{16,80}$/.test(session) ||
          query.getAll('sc-panel-transport').length !== 1 || query.get('sc-panel-transport') !== 'native') return null;
      return session;
    },
    control: value => lane(value, 'control'),
    // Keep each named request and each distinct notice acknowledgement. State announcements
    // of the same kind can share one queue slot.
    replaces: (queued, value) => queued.protocol === value.protocol && queued.type === value.type &&
      !(value.protocol === 'sugarcubes.session-notice' && value.type === 'shown' && queued.notice !== value.notice) &&
      !(value.protocol === 'sugarcubes.updates' && ['check', 'restart'].includes(value.type)) &&
      !(value.protocol === 'sugarcubes.release-notes' && value.type === 'load') &&
      value.protocol !== 'sugarcubes.file-choice',
    ordinary: value => lane(value, 'ordinary'),
    cancel: value => lane(value, 'cancel'),
    cancelled(value) {
      const envelope = { protocol: value.protocol, version: replyVersion(value), session: value.session,
        requestId: value.requestId };
      return value.type.startsWith('surface.') &&
        !['surface.capabilities.request', 'surface.presentation.request'].includes(value.type) ?
        { ...envelope, type: 'surface.reply', address: value.address, revision: value.revision,
          status: 'cancelled', message: '' } :
        { ...envelope, type: 'error.reply', failure: { status: 'cancelled', message: '' } };
    },
    // Settle a request the transport could not carry.
    failed: (value, status) => ({ protocol: value.protocol, version: replyVersion(value), session: value.session,
      requestId: value.requestId, type: 'error.reply', failure: { status, message: '' } }),
    // Accept only the expected reply to one admitted request, inline or bulk.
    reply: (request, value) => !!value && value.version === replyVersion(request) &&
      value.protocol === request.protocol && lane(value, 'reply') &&
      value.session === request.session && value.requestId === request.requestId &&
      acceptsReply(request.type, value),
    notification: (value, session) => !!value && value.session === session &&
      (value.protocol !== 'sugarcubes.canvas' || value.requestId === 0) &&
      lane(value, 'notification'),
  });
  Object.defineProperty(globalThis, '__sugarcubes_substitute_policy_v3', { value: policy });
  globalThis.__sugarcubes_substitute_install_v3?.();
})
