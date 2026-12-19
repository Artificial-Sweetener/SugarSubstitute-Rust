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
/** Associate a successful generation with its own saved document, even when another tab is active. */
import type { WorkflowGenerationEvent } from '../../execution/domain/WorkflowGenerationEvent.js';
import type { PromptId, WorkflowSessionId } from '../../execution/domain/ExecutionIdentity.js';
import type { OutputFileReference } from '../../execution/domain/WorkflowOutput.js';
import type { WorkflowSessionContext } from '../../execution/domain/WorkflowSession.js';

interface Candidate {
  readonly session: WorkflowSessionContext;
  readonly order: number;
  readonly source: number;
  readonly file: OutputFileReference;
}

/**
 * The saved path a run's preview may attach to: only while the tab it ran in is still open on the
 * same generation, so a tab replaced by another workflow never takes the earlier run's image.
 */
export function savedPathOfGeneration(
  open: () => readonly WorkflowSessionContext[],
  savedPath: (sessionId: WorkflowSessionId) => string | null,
): (session: WorkflowSessionContext) => string | null {
  return ({ sessionId, generation }) =>
    open().find((item) => item.sessionId === sessionId)?.generation === generation
      ? savedPath(sessionId)
      : null;
}

/** Keep only one image per unfinished prompt and the latest success per open tab. */
export class WorkflowThumbnails {
  readonly #pending = new Map<PromptId, Candidate>();
  readonly #latest = new Map<WorkflowSessionId, Candidate>();
  readonly #saved = new Map<WorkflowSessionId, { path: string; file: OutputFileReference }>();

  constructor(
    private readonly savedPath: (session: WorkflowSessionContext) => string | null,
    private readonly remember: (path: string, file: OutputFileReference) => void,
  ) {}

  /** Retain finals until success. Exact history can supply a cached final after the terminal. */
  receive(event: WorkflowGenerationEvent): void {
    if (event.type === 'closed') {
      this.#latest.delete(event.sessionId);
      this.#saved.delete(event.sessionId);
      for (const [id, entry] of this.#pending)
        if (entry.session.sessionId === event.sessionId) this.#pending.delete(id);
    } else if (event.type === 'disposed') {
      this.#pending.clear();
      this.#latest.clear();
      this.#saved.clear();
    } else if (event.type === 'settled') this.#pending.delete(event.promptId);
    else if (event.type === 'output' || event.type === 'terminal') {
      const { run } = event;
      const { session, order, promptId } = run;
      if (event.type === 'output' && event.retained) {
        const image = event.payload.images.find(
          (item) =>
            item &&
            item.file.type !== 'input' &&
            (item.mediaKind === 'image' || item.mediaKind === 'animated'),
        );
        const prior = this.#pending.get(promptId);
        if (image && (!prior || prior.source <= event.source.order))
          this.#pending.set(promptId, {
            session,
            order,
            source: event.source.order,
            file: image.file,
          });
      }
      const entry = this.#pending.get(promptId);
      const prior = this.#latest.get(session.sessionId);
      if (run.status === 'complete' && entry && (!prior || prior.order <= order)) {
        this.#latest.set(session.sessionId, entry);
        this.#save(session.sessionId);
      }
    }
  }

  /** A successful untitled workflow can become a saved file without running again. */
  refresh(open: readonly WorkflowSessionContext[]): void {
    for (const context of open) {
      if (this.#latest.get(context.sessionId)?.session.generation === context.generation)
        this.#save(context.sessionId);
    }
  }

  #save(id: WorkflowSessionId): void {
    const entry = this.#latest.get(id);
    if (!entry) return;
    const path = this.savedPath(entry.session);
    if (!path) return;
    const prior = this.#saved.get(id);
    if (prior?.path === path && prior.file === entry.file) return;
    this.#saved.set(id, { path, file: entry.file });
    this.remember(path, entry.file);
  }
}
