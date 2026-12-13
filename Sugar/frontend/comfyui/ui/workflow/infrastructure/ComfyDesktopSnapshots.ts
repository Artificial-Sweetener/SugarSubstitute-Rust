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
/** Retain immutable document samples by occurrence, separately from the live graph callbacks. */
import type { SessionDocument } from '../../../../../integrations/contracts/SessionProtocol.generated.js';
import type { WorkflowSessionId } from '../../execution/domain/ExecutionIdentity.js';
import type {
  WorkflowSessionContext,
  WorkflowSessionSnapshot,
} from '../../execution/domain/WorkflowSession.js';
import { decodeComfyWorkflowSources } from '../../execution/infrastructure/ComfyWorkflowSourceDecoder.js';
import type { WorkflowOutputIdentities } from '../../execution/application/WorkflowOutputIdentities.js';
import type { DesktopWorkspaceBindings } from '../application/DesktopWorkspaceBindings.js';
import { DesktopSessionRefusal } from '../domain/DesktopSession.js';
import type { ComfyDesktopDocuments } from './ComfyDesktopDocuments.js';

interface Sample {
  readonly generation: number;
  readonly active: boolean;
  readonly entryId: string;
  readonly document: SessionDocument;
  readonly background: readonly unknown[] | null;
}

/** Compare the stored strings directly. The viewport has an independent navigation revision. */
function sameDocument(a: SessionDocument, b: SessionDocument): boolean {
  return (
    a.graphJson === b.graphJson &&
    a.baselineGraphJson === b.baselineGraphJson &&
    a.name === b.name &&
    a.path === b.path &&
    a.sourceIdentity === b.sourceIdentity &&
    a.temporary === b.temporary &&
    a.dirty === b.dirty
  );
}

/** Keep one admitted sample per tab. Only the active graph can be edited without replacing a tracker. */
export class ComfyDesktopSnapshots {
  readonly #samples = new Map<WorkflowSessionId, Sample>();
  constructor(
    private readonly documents: ComfyDesktopDocuments,
    private readonly bindings: DesktopWorkspaceBindings,
    private readonly identities: WorkflowOutputIdentities,
  ) {}

  /** Never hand a closed or reconfigured tab's bytes to another generation. */
  synchronize(snapshot: WorkflowSessionSnapshot): void {
    const open = new Map(snapshot.open.map((context) => [context.sessionId, context.generation]));
    for (const [id, sample] of this.#samples)
      if (open.get(id) !== sample.generation) this.#samples.delete(id);
  }

  /** Compare silent edits at explicit synchronization boundaries and re-use untouched inactive documents. */
  sample(context: WorkflowSessionContext, active: boolean, prime: boolean): void {
    const id = context.sessionId;
    const prior = this.#samples.get(id);
    const before = this.bindings.binding(id);
    try {
      const background = active ? null : this.documents.backgroundState(context);
      if (
        !prime &&
        prior &&
        !prior.active &&
        prior.entryId === before.entryId &&
        prior.generation === context.generation &&
        prior.document.graphRevision === before.graphRevision &&
        background &&
        prior.background &&
        background.every((value, i) => value === prior.background?.[i])
      )
        return;
      const document = this.documents.capture(context, before.graphRevision);
      const announced =
        prior &&
        prior.entryId === before.entryId &&
        prior.document.graphRevision !== before.graphRevision;
      const changed = !prior || !sameDocument(prior.document, document);
      if (!prime && !announced && changed) this.bindings.edit(id);
      this.bindings.sampled(id);
      const binding = this.bindings.binding(id);
      if (prime || announced || changed || prior?.entryId !== binding.entryId)
        this.identities.sources(
          binding,
          decodeComfyWorkflowSources(JSON.parse(document.graphJson) as unknown),
        );
      this.#samples.set(id, {
        active,
        background,
        entryId: binding.entryId,
        generation: context.generation,
        document:
          document.graphRevision === binding.graphRevision
            ? document
            : Object.freeze({ ...document, graphRevision: binding.graphRevision }),
      });
    } catch (error: unknown) {
      this.#samples.delete(id);
      throw error;
    }
  }

  /** The root graph already notified the host. Its next checkpoint samples the complete edit. */
  pending(context: WorkflowSessionContext, revision: number): boolean {
    const sample = this.#samples.get(context.sessionId);
    return sample?.generation === context.generation && sample.document.graphRevision !== revision;
  }

  /** Read the sampled viewport for navigation-only updates. */
  view(id: WorkflowSessionId): SessionDocument['view'] | undefined {
    return this.#samples.get(id)?.document.view;
  }

  /** A changed document cannot cross an asynchronous checkpoint boundary under its old revision. */
  capture(context: WorkflowSessionContext, revision: number): SessionDocument {
    const sample = this.#samples.get(context.sessionId);
    if (!sample)
      throw new DesktopSessionRefusal('not-committed', 'The workflow has no admitted document.');
    if (
      sample.generation !== context.generation ||
      sample.document.graphRevision !== revision ||
      sample.entryId !== this.bindings.binding(context.sessionId).entryId
    )
      throw new DesktopSessionRefusal(
        'stale',
        'The sampled workflow changed before checkpoint capture.',
      );
    return sample.document;
  }

  /** Release all graph and tracker references on page retirement. */
  dispose(): void {
    this.#samples.clear();
  }
}
