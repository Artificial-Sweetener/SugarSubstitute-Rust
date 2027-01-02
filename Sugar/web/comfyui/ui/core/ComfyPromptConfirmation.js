import { comfyPromptHistoryEntry } from './ComfyPromptHistory.js';
import { COMFY_PROMPT_QUEUE, comfyPromptHistoryPath } from './ComfyPromptQueueRoutes.js';
import { comfyQueueHoldings, comfyQueuePosition } from './ComfyQueuedPrompts.js';
/** Waits before each look for a run whose reply was lost; ComfyUI may still be validating it. */
const CONFIRMATION_WAITS_MS = [0, 250, 500, 1000, 2000, 4000];
/** Accept a run ComfyUI has; a run it does not have by the last look ends unconfirmed. */
export async function confirmComfyPrompt(api, id, cause) {
    for (const wait of CONFIRMATION_WAITS_MS) {
        if (wait)
            await new Promise((resolve) => setTimeout(resolve, wait));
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
        if (presence === 'unknown')
            break;
    }
    throw new ComfyPromptUnconfirmedError(id, cause);
}
/** Look for one job in ComfyUI's queue, then in the history a finished job moves to. */
async function presenceOf(api, id) {
    try {
        const holdings = comfyQueueHoldings(await api.timedJson(COMFY_PROMPT_QUEUE));
        const held = holdings.recognized ? holdings.jobs.get(id) : null;
        if (held)
            return { number: comfyQueuePosition(held.row, id) };
        const history = comfyPromptHistoryEntry(await api.timedJson(comfyPromptHistoryPath(id)), id);
        if (history.kind === 'recorded')
            return { number: comfyQueuePosition(history.entry.prompt, id) };
        return holdings.recognized && history.kind === 'absent' ? 'absent' : 'unknown';
    }
    catch {
        return 'unknown';
    }
}
/** Report a run that was sent once and that ComfyUI neither confirmed nor refused. */
export class ComfyPromptUnconfirmedError extends Error {
    promptId;
    constructor(promptId, cause) {
        super('ComfyUI did not confirm this run. Check the queue before running it again.', { cause });
        this.promptId = promptId;
        this.name = 'ComfyPromptUnconfirmedError';
    }
}
