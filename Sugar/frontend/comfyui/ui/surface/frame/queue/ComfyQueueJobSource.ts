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
/** Read ComfyUI's server-wide jobs and project the active execution's progress. */
import { ComfyApiEvents } from '../../../core/ComfyApiEvents.js';
import { onComfyReconnected } from '../../../core/ComfyReconnection.js';
import { comfyQueuedPrompts } from '../../../core/ComfyQueuedPrompts.js';
import type { WorkflowProgressStore } from '../../../execution/application/WorkflowProgressStore.js';
import { promptId } from '../../../execution/domain/ExecutionIdentity.js';
import { COMFY_PROMPT_QUEUE } from '../../../core/ComfyPromptQueueRoutes.js';
import { ACTIVE_COMFY_JOBS, FINISHED_COMFY_JOBS, comfyJobPath } from './ComfyJobRoutes.js';
import { comfyFileViewPath } from '../../../core/ComfyFileView.js';
import { isRecord } from '../../../types/common.js';
import {
  NO_QUEUE_PROGRESS,
  type QueueJob,
  type QueueJobStatus,
  type QueueProgress,
} from './GenerationQueueRows.js';

/** The part of ComfyUI's API client the queue reads through. */
export interface ComfyQueueApi {
  fetchApi(route: string, options?: RequestInit): Promise<Response>;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/** Everything the queue shows, as of ComfyUI's latest word. */
export interface QueueSnapshot {
  readonly jobs: readonly QueueJob[];
  readonly progress: QueueProgress;
}

/** Refresh the queue badge promptly, but do not read all jobs for every event of a scene burst. */
const SIGNAL_INTERVAL_MS = 100;

/** ComfyUI's events after which its job lists may have changed. */
const REFRESH_EVENTS = [
  'status',
  'execution_start',
  'execution_success',
  'execution_error',
  'execution_interrupted',
] as const;
const STATUSES: Readonly<Record<string, QueueJobStatus>> = {
  pending: 'pending',
  in_progress: 'running',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
};

/**
 * Own the queue's view of ComfyUI's jobs.
 *
 * ComfyUI's job lists do not carry the workflow a job was queued from. The page that queues a job
 * records its workflow tab's name in the job's extra data, so the name of a waiting or running job
 * is read from ComfyUI's queue, and the name of a finished job from that job's own record, once
 * each. Nobody asks for these reads, so one that fails is only diagnosed, and the last good
 * snapshot stays in place.
 */
export class ComfyQueueJobSource {
  readonly #names = new Map<string, string | null>();
  readonly #listeners = new Set<(snapshot: QueueSnapshot) => void>();
  #lastSignalRead = -Infinity;
  #scheduled: ReturnType<typeof setTimeout> | null = null;
  readonly #onRefresh = (event: Event): void => {
    // ComfyUI sends an empty status when its connection closes; the reconnection asks again.
    if (event.type === 'status' && 'detail' in event && event.detail === null) return;
    if (this.#scheduled !== null) return;
    const wait = this.#lastSignalRead + SIGNAL_INTERVAL_MS - performance.now();
    if (wait <= 0) this.#readSignal();
    else this.#scheduled = setTimeout(() => this.#readSignal(), wait);
  };

  #readSignal(): void {
    this.#scheduled = null;
    this.#lastSignalRead = performance.now();
    void this.refresh();
  }

  #cancelSignal(): void {
    if (this.#scheduled !== null) clearTimeout(this.#scheduled);
    this.#scheduled = null;
    this.#lastSignalRead = -Infinity;
  }

  readonly #eventApi: ComfyApiEvents;
  #jobs: readonly QueueJob[] = [];
  #preview: { readonly blob: Blob; readonly url: string } | null = null;
  #stopProgress: (() => void) | null = null;
  #stopReconnections: (() => void) | null = null;
  #reading: Promise<void> | null = null;
  #again = false;
  #started = false;
  #listed = false;
  #workflowNamesVisible = true;

  /** Project node names when the running workflow is present in the page. */
  constructor(
    private readonly api: ComfyQueueApi,
    private readonly diagnose: (error: unknown) => void,
    private readonly progress: Pick<
      WorkflowProgressStore,
      'readActive' | 'subscribe'
    > | null = null,
    private readonly nodeName: (nodeId: string) => string | null = () => null,
    private readonly urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL,
  ) {
    this.#eventApi = new ComfyApiEvents(api);
  }

  /** The latest snapshot, for a view that opens between changes. */
  get snapshot(): QueueSnapshot {
    const active = this.progress?.readActive();
    const blob = active?.preview ?? null;
    if ((this.#preview?.blob ?? null) !== blob) {
      this.#forgetPreview();
      if (blob && this.#started) this.#preview = { blob, url: this.urls.createObjectURL(blob) };
    }
    if (!active) return { jobs: this.#jobs, progress: NO_QUEUE_PROGRESS };
    const job = this.#jobs.find((candidate) => promptId(candidate.id) === active.id);
    const jobs =
      job?.status === 'pending'
        ? this.#jobs.map((candidate) =>
            candidate === job ? { ...candidate, status: 'running' as const } : candidate,
          )
        : this.#jobs;
    return {
      jobs,
      progress: {
        jobId: job?.id ?? null,
        percent: active.workflow === null ? null : Math.round(active.workflow),
        node: active.node === null ? null : this.nodeName(active.node),
        nodePercent: active.sampler === null ? null : Math.round(active.sampler),
        previewUrl: this.#preview?.url ?? null,
      },
    };
  }

  /** The first successful listing takes over from the native button's startup count. */
  get listed(): boolean {
    return this.#listed;
  }

  /** Follow ComfyUI's queue until the returned function is called. */
  subscribe(listener: (snapshot: QueueSnapshot) => void): () => void {
    this.#listeners.add(listener);
    if (!this.#started) {
      this.#started = true;
      for (const type of REFRESH_EVENTS) this.#eventApi.addEventListener(type, this.#onRefresh);
      this.#stopReconnections = onComfyReconnected(this.#eventApi, () => void this.refresh());
      this.#stopProgress = this.progress?.subscribe(() => this.#publish()) ?? null;
      void this.refresh();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0 || !this.#started) return;
      this.#started = false;
      this.#cancelSignal();
      for (const type of REFRESH_EVENTS) this.#eventApi.removeEventListener(type, this.#onRefresh);
      this.#stopReconnections?.();
      this.#stopReconnections = null;
      this.#stopProgress?.();
      this.#stopProgress = null;
      this.#forgetPreview();
    };
  }

  /** A badge needs only job statuses. Fetch the workflow names when a list becomes visible. */
  setWorkflowNamesVisible(visible: boolean): void {
    if (visible === this.#workflowNamesVisible) return;
    this.#workflowNamesVisible = visible;
    if (visible && this.#started && this.#jobs.some((job) => !this.#names.has(job.id)))
      void this.refresh();
  }

  /** Read ComfyUI's jobs again; overlapping requests collapse into one further read. */
  refresh(): Promise<void> {
    if (this.#scheduled !== null) this.#cancelSignal();
    if (this.#reading) {
      this.#again = true;
      return this.#reading;
    }
    const reading = this.#readJobs();
    this.#reading = reading;
    return reading;
  }

  async #readJobs(): Promise<void> {
    try {
      do {
        this.#again = false;
        const [active, history] = await Promise.all([
          this.#list(ACTIVE_COMFY_JOBS),
          this.#list(FINISHED_COMFY_JOBS),
        ]);
        const records = [...active, ...history];
        if (this.#workflowNamesVisible) await this.#learnNames(records);
        this.#jobs = records.flatMap((record) => this.#job(record));
        this.#listed = true;
        this.#publish();
      } while (this.#again);
    } catch (error: unknown) {
      this.diagnose(error);
    } finally {
      this.#reading = null;
    }
  }

  async #json(route: string): Promise<unknown> {
    const response = await this.api.fetchApi(route);
    if (!response.ok) throw new Error(`ComfyUI answered ${String(response.status)} for ${route}`);
    return (await response.json()) as unknown;
  }

  async #list(route: string): Promise<readonly Record<string, unknown>[]> {
    const reply = await this.#json(route);
    const jobs = isRecord(reply) && Array.isArray(reply.jobs) ? reply.jobs : [];
    return jobs.filter(isRecord);
  }

  /** Learn the workflow name of every job not yet asked about. */
  async #learnNames(records: readonly Record<string, unknown>[]): Promise<void> {
    const unknown = records.filter(
      (record) => typeof record.id === 'string' && !this.#names.has(record.id),
    );
    if (unknown.some((record) => record.status === 'pending' || record.status === 'in_progress')) {
      const queue = await this.#json(COMFY_PROMPT_QUEUE);
      for (const prompt of comfyQueuedPrompts(queue))
        this.#names.set(prompt.id, workflowName(prompt.extraData));
    }
    await Promise.all(
      unknown
        .filter((record) => !this.#names.has(record.id as string))
        .filter((record) => record.status !== 'pending' && record.status !== 'in_progress')
        .map(async (record) => {
          const id = record.id as string;
          try {
            const detail = await this.#json(comfyJobPath(id));
            const workflow = isRecord(detail) && isRecord(detail.workflow) ? detail.workflow : null;
            this.#names.set(id, workflowName(workflow?.extra_data));
          } catch (error: unknown) {
            // One unreadable record must not hide the queue; the job is named as ComfyUI names it.
            this.#names.set(id, null);
            this.diagnose(error);
          }
        }),
    );
    // Forget jobs ComfyUI no longer lists, so the cache cannot grow without bound.
    const listed = new Set(records.map((record) => record.id));
    for (const id of [...this.#names.keys()]) if (!listed.has(id)) this.#names.delete(id);
  }

  #job(record: Record<string, unknown>): QueueJob[] {
    const status = typeof record.status === 'string' ? STATUSES[record.status] : undefined;
    if (typeof record.id !== 'string' || !status) return [];
    const preview = isRecord(record.preview_output) ? record.preview_output : null;
    const error = isRecord(record.execution_error) ? record.execution_error : null;
    return [
      {
        id: record.id,
        status,
        priority: number(record.priority) ?? 0,
        createTime: number(record.create_time),
        startTime: number(record.execution_start_time),
        endTime: number(record.execution_end_time),
        workflowName: this.#names.get(record.id) ?? null,
        // ComfyUI numbers jobs as they are queued; a job sent to the front has no place in that count.
        runNumber: runNumber(record.priority),
        workflowId: typeof record.workflow_id === 'string' ? record.workflow_id : null,
        outputFile: preview && typeof preview.filename === 'string' ? preview.filename : null,
        outputSubfolder:
          preview && typeof preview.subfolder === 'string' ? preview.subfolder : null,
        outputKind: mediaKind(preview),
        previewUrl: previewUrl(preview),
        outputsCount: number(record.outputs_count) ?? 0,
        error:
          error && typeof error.exception_message === 'string' ? error.exception_message : null,
        errorDetail: error,
      },
    ];
  }

  #forgetPreview(): void {
    if (this.#preview !== null) this.urls.revokeObjectURL(this.#preview.url);
    this.#preview = null;
  }

  #publish(): void {
    const snapshot = this.snapshot;
    for (const listener of this.#listeners) listener(snapshot);
  }
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Read the workflow tab name the queueing page recorded in a job's extra data. */
function workflowName(extra: unknown): string | null {
  const saving = isRecord(extra) ? extra.sugarcubes_output_saving : null;
  const name = isRecord(saving) ? saving.workflow_name : null;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/** Address a job's preview through ComfyUI's own view route. */
function previewUrl(preview: Record<string, unknown> | null): string | null {
  if (!preview || typeof preview.filename !== 'string') return null;
  const query = new URLSearchParams({ filename: preview.filename });
  if (typeof preview.type === 'string') query.set('type', preview.type);
  if (typeof preview.subfolder === 'string') query.set('subfolder', preview.subfolder);
  return comfyFileViewPath(query, 'api');
}

/** Name the kind of media a job produced, as ComfyUI labels its preview. */
function mediaKind(preview: Record<string, unknown> | null): QueueJob['outputKind'] {
  if (!preview) return null;
  const kind = typeof preview.mediaType === 'string' ? preview.mediaType : '';
  if (kind === 'images' || kind === 'image') return 'image';
  if (kind === 'video') return 'video';
  if (kind === 'audio') return 'audio';
  const name = typeof preview.filename === 'string' ? preview.filename.toLowerCase() : '';
  if (/\.(png|jpe?g|webp|gif|bmp)$/.test(name)) return 'image';
  if (/\.(mp4|webm|mov|mkv)$/.test(name)) return 'video';
  if (/\.(wav|mp3|flac|ogg)$/.test(name)) return 'audio';
  return 'other';
}

/** The job's place in ComfyUI's count of queued jobs, when it has one. */
function runNumber(priority: unknown): number | null {
  return typeof priority === 'number' && Number.isInteger(priority) && priority > 0
    ? priority
    : null;
}
