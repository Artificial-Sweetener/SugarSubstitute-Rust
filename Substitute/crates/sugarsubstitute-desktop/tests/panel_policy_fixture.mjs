// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
// Read the same generated admission and compose the same bootstrap expression as the native host.
import { readFileSync } from 'node:fs';

export const admission = JSON.parse(readFileSync(
  new URL('../../../../Sugar/integrations/contracts/BridgeAdmission.generated.json', import.meta.url), 'utf8'));
const code = readFileSync(new URL('../src/main_actor/panel/bridge_protocol.js', import.meta.url), 'utf8');
export const policySource = `${code.trimEnd()}(${JSON.stringify(admission)});\n`;
