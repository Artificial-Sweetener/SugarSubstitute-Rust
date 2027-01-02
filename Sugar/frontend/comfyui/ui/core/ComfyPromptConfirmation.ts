//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Recover an ambiguous submission from the host's own queue and history without replaying it. */
import type { ComfyApiRequests } from './ComfyApiRequests.js';
import { comfyPromptHistoryEntry } from './ComfyPromptHistory.js';
import { COMFY_PROMPT_QUEUE, comfyPromptHistoryPath } from './ComfyPromptQueueRoutes.js';
import { comfyQueueHoldings, comfyQueuePosition } from './ComfyQueuedPrompts.js';

/** What ComfyUI's prompt route answers: a queued run, or a refusal ComfyUI's page explains. */
export interface ComfyPromptAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** Waits before each look for a run whose reply was lost; ComfyUI may still be validating it. */
const CONFIRMATION_WAITS_MS = [0, 250, 500, 1000, 2000, 4000] as const;

/** Whether ComfyUI has a job, has none, or could not be asked. */
type JobPresence = { number: number | null } | 'absent' | 'unknown';

/** Accept a run ComfyUI has; a run it does not have by the last look ends unconfirmed. */
export async function confirmComfyPrompt(
  api: ComfyApiRequests,
  id: string,
  cause: unknown,
): Promise<ComfyPromptAnswer> {
  for (const wait of CONFIRMATION_WAITS_MS) {
    if (wait) await new Promise<void>((resolve) => setTimeout(resolve, wait));
    const presence = await presenceOf(api, id);
    if (typeof presence === 'object')
      return {
        status: 200,
        body: {
          accepted: true,
          prompt_id: id,
          number: presence.number,
          error: null,
          node_errors: {},
        },
      };
    // A server that cannot be asked now will not say more on the next look.
    if (presence === 'unknown') break;
  }
  throw new ComfyPromptUnconfirmedError(id, cause);
}

/** Look for one job in ComfyUI's queue, then in the history a finished job moves to. */
async function presenceOf(api: ComfyApiRequests, id: string): Promise<JobPresence> {
  try {
    const holdings = comfyQueueHoldings(await api.timedJson(COMFY_PROMPT_QUEUE));
    const held = holdings.recognized ? holdings.jobs.get(id) : null;
    if (held) return { number: comfyQueuePosition(held.row, id) };
    const history = comfyPromptHistoryEntry(await api.timedJson(comfyPromptHistoryPath(id)), id);
    if (history.kind === 'recorded')
      return { number: comfyQueuePosition(history.entry.prompt, id) };
    return holdings.recognized && history.kind === 'absent' ? 'absent' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Report a run that was sent once and that ComfyUI neither confirmed nor refused. */
export class ComfyPromptUnconfirmedError extends Error {
  constructor(
    readonly promptId: string,
    cause: unknown,
  ) {
    super('ComfyUI did not confirm this run. Check the queue before running it again.', { cause });
    this.name = 'ComfyPromptUnconfirmedError';
  }
}
