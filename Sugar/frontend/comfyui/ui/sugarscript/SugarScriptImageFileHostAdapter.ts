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
/** Compose independent SugarScript and reconciled-workflow PNG import paths. */
import type { WorkflowFileIntent } from '../core/file_drag/DraggedFiles.js';
import { newComfyWorkflowTitle, openEmbeddedComfyWorkflow } from '../core/ComfyWorkflowOpening.js';
import { imageWorkflowSubgraphs } from '../graph/ComfyWorkflowDefinitions.js';

import {
  PngSugarScriptArtifactError,
  readPngSugarScriptMetadata,
  type PngSugarScriptMetadata,
} from './PngSugarScriptArtifactReader.js';

/** What an open that reported its failure returns: nothing was opened to restore a run into. */
const NOT_OPENED = Symbol('not opened');

export interface SugarScriptFileHost {
  handleFile(file: File, ...arguments_: unknown[]): Promise<unknown>;
}

interface SugarScriptImageFeedback {
  push?(severity: string, summary: string, detail?: string): unknown;
}

interface SugarScriptImageFileHostAdapterOptions {
  host: SugarScriptFileHost;
  beginFile(file: File, active: () => boolean): WorkflowFileIntent;
  importSource(source: string, intent: WorkflowFileIntent): Promise<unknown>;
  /** `source` is the workflow's saved text when its whole numbers must stay exact. */
  importWorkflow(
    workflow: Record<string, unknown>,
    source: string | undefined,
    intent: WorkflowFileIntent,
  ): Promise<unknown>;
  validateWorkflow(workflow: Record<string, unknown>): Promise<unknown>;
  retainWorkflowSource(source: string): Promise<unknown>;
  /** Bring a generated image's run back to the output canvas of the workflow it opened. */
  restoreRun?(intent: WorkflowFileIntent, runId: string): Promise<unknown>;
  feedback?: SugarScriptImageFeedback | null;
  readErrorMessage(error: unknown): string;
}

/** Own one reversible host method adaptation for SugarScript-bearing PNGs. */
export class SugarScriptImageFileHostAdapter {
  readonly #host: SugarScriptFileHost;
  readonly #beginFile: SugarScriptImageFileHostAdapterOptions['beginFile'];
  readonly #importSource: (source: string, intent: WorkflowFileIntent) => Promise<unknown>;
  readonly #importWorkflow: (
    workflow: Record<string, unknown>,
    source: string | undefined,
    intent: WorkflowFileIntent,
  ) => Promise<unknown>;
  readonly #validateWorkflow: (workflow: Record<string, unknown>) => Promise<unknown>;
  readonly #retainWorkflowSource: (source: string) => Promise<unknown>;
  readonly #restoreRun: ((intent: WorkflowFileIntent, runId: string) => Promise<unknown>) | null;
  readonly #feedback: SugarScriptImageFeedback | null;
  readonly #readErrorMessage: (error: unknown) => string;
  readonly #original: SugarScriptFileHost['handleFile'];
  #installed: SugarScriptFileHost['handleFile'] | null = null;
  #active = false;

  /** Bind the existing host loader and native SugarScript import use case. */
  constructor(options: SugarScriptImageFileHostAdapterOptions) {
    this.#host = options.host;
    this.#beginFile = options.beginFile;
    this.#importSource = options.importSource;
    this.#importWorkflow = options.importWorkflow;
    this.#validateWorkflow = options.validateWorkflow;
    this.#retainWorkflowSource = options.retainWorkflowSource;
    this.#restoreRun = options.restoreRun ?? null;
    this.#feedback = options.feedback ?? null;
    this.#readErrorMessage = options.readErrorMessage;
    this.#original = options.host.handleFile;
  }

  /** Install idempotently while retaining exact delegation for every other file. */
  setup(): void {
    if (this.#active) return;
    this.#active = true;
    this.#installed = (file, ...arguments_) => this.#handle(file, arguments_);
    this.#host.handleFile = this.#installed;
  }

  /** Restore the exact loader only while this adapter still owns it. */
  dispose(): void {
    if (!this.#active) return;
    this.#active = false;
    if (this.#host.handleFile === this.#installed) {
      this.#host.handleFile = this.#original;
    }
    this.#installed = null;
  }

  /** Validate each attached representation before choosing its declared authority. */
  async #handle(file: File, arguments_: readonly unknown[]): Promise<unknown> {
    const installed = this.#installed;
    const intent = this.#beginFile(
      file,
      () =>
        installed !== null && this.#installed === installed && this.#host.handleFile === installed,
    );
    if (!isPng(file)) return this.#delegate(intent, arguments_);
    let metadata;
    try {
      metadata = await readPngSugarScriptMetadata(file);
    } catch (error: unknown) {
      if (!isRecognizedSugarScriptFailure(error)) {
        return await this.#delegate(intent, arguments_);
      }
      this.#reportFailure(error);
      return undefined;
    }
    if (metadata.sugarScript === null && metadata.workflow === null) {
      return this.#delegate(intent, arguments_);
    }
    intent.requireCurrent();
    const result = await this.#open(intent, arguments_, metadata);
    if (result === NOT_OPENED) return undefined;
    intent.requireCurrent();
    // A generated image brings its run back to the workflow it opened, however it was opened.
    if (metadata.output) await this.#restoreRunWithoutBlocking(intent, metadata.output.runId);
    return result;
  }

  /** Open the image's workflow by its declared authority; a reported failure opens nothing. */
  async #open(
    intent: WorkflowFileIntent,
    arguments_: readonly unknown[],
    metadata: PngSugarScriptMetadata,
  ): Promise<unknown> {
    const file = intent.file;
    if (metadata.sugarScript === null && isDocumentCarriedWorkflow(metadata.workflow)) {
      try {
        const result = await this.#importWorkflow(
          metadata.workflow,
          metadata.workflowSource ?? undefined,
          intent,
        );
        this.#feedback?.push?.('success', 'Cube workflow imported', file.name);
        return result;
      } catch (error: unknown) {
        // Comfy cannot load Cubes that hold no native nodes, so there is nothing to fall back to.
        this.#reportFailure(error, 'Cube workflow import failed');
        return NOT_OPENED;
      }
    }
    if (metadata.sugarScript === null && isManagedCubeWorkflow(metadata.workflow)) {
      try {
        const result = await this.#importWorkflow(metadata.workflow, undefined, intent);
        this.#feedback?.push?.('success', 'Cube workflow imported', file.name);
        return result;
      } catch (error: unknown) {
        return this.#loadEmbeddedWorkflow(intent, arguments_, metadata.workflow, null, error);
      }
    }
    if (metadata.sugarScript === null) return this.#delegate(intent, arguments_, metadata.workflow);

    const managedWorkflow = isManagedCubeWorkflow(metadata.workflow) ? metadata.workflow : null;
    let workflowValidated = false;
    let workflowValidationFailure: unknown;
    if (managedWorkflow) {
      try {
        await this.#validateWorkflow(managedWorkflow);
        workflowValidated = true;
      } catch (error: unknown) {
        workflowValidationFailure = error;
      }
    }
    try {
      const result = await this.#importSource(metadata.sugarScript, intent);
      this.#feedback?.push?.('success', 'SugarScript workflow imported', file.name);
      return result;
    } catch (error: unknown) {
      if (managedWorkflow && workflowValidated) {
        let result: unknown;
        try {
          result = await this.#importWorkflow(managedWorkflow, undefined, intent);
        } catch (workflowError: unknown) {
          return this.#loadEmbeddedWorkflow(
            intent,
            arguments_,
            managedWorkflow,
            metadata.sugarScript,
            workflowError,
          );
        }
        intent.requireCurrent();
        await this.#retainSourceWithoutBlocking(metadata.sugarScript);
        this.#feedback?.push?.(
          'warning',
          'Workflow imported after SugarScript failed',
          this.#readErrorMessage(error),
        );
        return result;
      }
      if (metadata.workflow !== null) {
        return this.#loadEmbeddedWorkflow(
          intent,
          arguments_,
          metadata.workflow,
          metadata.sugarScript,
          workflowValidationFailure ?? error,
        );
      }
      this.#reportFailure(error);
      return NOT_OPENED;
    }
  }

  /** Show the run's images; a failure is reported and never undoes the opened workflow. */
  async #restoreRunWithoutBlocking(intent: WorkflowFileIntent, runId: string): Promise<void> {
    if (!this.#restoreRun) return;
    try {
      await this.#restoreRun(intent, runId);
    } catch (error: unknown) {
      this.#feedback?.push?.('warning', 'Run images not restored', this.#readErrorMessage(error));
    }
  }

  /** Load attached workflow bytes when optional Cube reconstruction is unavailable. */
  async #loadEmbeddedWorkflow(
    intent: WorkflowFileIntent,
    arguments_: readonly unknown[],
    workflow: Record<string, unknown>,
    source: string | null,
    reconstructionFailure: unknown,
  ): Promise<unknown> {
    try {
      const result = await this.#delegate(intent, arguments_, workflow);
      intent.requireCurrent();
      if (source !== null) await this.#retainSourceWithoutBlocking(source);
      this.#feedback?.push?.(
        'warning',
        'Embedded workflow loaded after reconstruction failed',
        this.#readErrorMessage(reconstructionFailure),
      );
      return result;
    } catch (error: unknown) {
      this.#reportFailure(error, 'Recipe image import failed');
      return NOT_OPENED;
    }
  }

  /** Preserve optional SugarScript without making a usable workflow fail. */
  async #retainSourceWithoutBlocking(source: string): Promise<void> {
    try {
      await this.#retainWorkflowSource(source);
    } catch {
      // The workflow remains authoritative when optional source retention fails.
    }
  }

  /** Present one recognized metadata or compilation failure without host fallback. */
  #reportFailure(error: unknown, summary = 'SugarScript image import failed'): void {
    this.#feedback?.push?.('error', summary, this.#readErrorMessage(error));
  }

  /** Preserve the original receiver and all evolving host arguments. */
  #delegate(
    intent: WorkflowFileIntent,
    arguments_: readonly unknown[],
    embeddedWorkflow?: Record<string, unknown> | null,
  ): Promise<unknown> {
    intent.requireCurrent();
    const file = intent.file;
    const match = /^(.*)(\.(?:json|png|webp|avif|svg|webm|mp4|mov|m4v|mp3|ogg|flac|glb))$/i.exec(
      file.name,
    );
    const title = match?.[1] ?? '';
    const open = (name: string): Promise<unknown> => {
      const selected =
        title && name !== title
          ? new File([file], name + (match?.[2] ?? ''), {
              type: file.type,
              lastModified: file.lastModified,
            })
          : file;
      return Reflect.apply(this.#original, this.#host, [
        selected,
        ...arguments_,
      ]) as Promise<unknown>;
    };
    if (embeddedWorkflow && title)
      return openEmbeddedComfyWorkflow(
        this.#host,
        embeddedWorkflow,
        title,
        arguments_,
        () => open(title),
        intent,
      );
    return open(title ? newComfyWorkflowTitle(this.#host, title) : title);
  }
}

/** Narrow an evolving Comfy application to the stable file-loader capability. */
export function isSugarScriptFileHost(value: unknown): value is SugarScriptFileHost {
  return typeof (value as Partial<SugarScriptFileHost> | null)?.handleFile === 'function';
}

/** Recognize PNGs before invoking the strict artifact reader. */
function isPng(file: File): boolean {
  return (
    file.type.toLocaleLowerCase() === 'image/png' || file.name.toLocaleLowerCase().endsWith('.png')
  );
}

/** Recognize only group-era workflows owned by SugarCubes. */
function isManagedCubeWorkflow(
  workflow: Record<string, unknown> | null,
): workflow is Record<string, unknown> {
  if (!workflow || !Array.isArray(workflow.groups)) return false;
  return workflow.groups.some((group) => {
    if (typeof group !== 'object' || group === null || Array.isArray(group)) return false;
    const metadata = (group as Record<string, unknown>).sugarcubes;
    if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return false;
    const values = metadata as Record<string, unknown>;
    return (
      values.managed !== false &&
      typeof values.cube_id === 'string' &&
      typeof values.cube_version === 'string'
    );
  });
}

/**
 * Recognize a workflow SugarSubstitute's Python application saved: every Cube definition holds
 * its Cube document and no native nodes. A workflow this page saved carries native nodes beside
 * each document and loads through Comfy as it is.
 */
function isDocumentCarriedWorkflow(
  workflow: Record<string, unknown> | null,
): workflow is Record<string, unknown> {
  const subgraphs = imageWorkflowSubgraphs(workflow);
  if (!Array.isArray(subgraphs)) return false;
  let documents = 0;
  for (const subgraph of subgraphs as unknown[]) {
    if (typeof subgraph !== 'object' || subgraph === null) continue;
    const { extra, nodes } = subgraph as Record<string, unknown>;
    const document =
      typeof extra === 'object' && extra !== null
        ? (extra as Record<string, unknown>).sugarcubes_document
        : null;
    if (typeof document !== 'object' || document === null) continue;
    // The Python application wrote an explicit empty node list; anything else is not its form.
    if (!Array.isArray(nodes) || nodes.length > 0) return false;
    documents += 1;
  }
  return documents > 0;
}

/** Consume only failures that prove SugarScript metadata was present. */
function isRecognizedSugarScriptFailure(error: unknown): boolean {
  if (!(error instanceof PngSugarScriptArtifactError)) return false;
  return (
    error.code === 'image.duplicate_sugarscript' ||
    error.code === 'image.duplicate_workflow' ||
    error.code === 'image.source_too_large' ||
    error.code === 'image.workflow_too_large' ||
    error.code === 'image.invalid_workflow' ||
    error.message.includes("'sugar_script'") ||
    error.message.includes("'workflow'")
  );
}
