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
/** Read ComfyUI's jobs, the running job's progress and each job's workflow name. */
import { comfyQueuedPrompts } from '../../../core/ComfyQueuedPrompts.js';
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

/** ComfyUI's events after which its job lists may have changed. */
const REFRESH_EVENTS = [
  'status',
  'execution_start',
  'execution_success',
  'execution_error',
  'execution_interrupted',
  'reconnected',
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
 * each. Reads that fail are reported and leave the last good snapshot in place.
 */
export class ComfyQueueJobSource {
  readonly #names = new Map<string, string | null>();
  readonly #listeners = new Set<(snapshot: QueueSnapshot) => void>();
  readonly #onRefresh = (): void => void this.refresh();
  readonly #onProgress = (event: Event): void => this.#progress(event);
  readonly #onPreview = (event: Event): void => this.#previewed(event);
  #snapshot: QueueSnapshot = { jobs: [], progress: NO_QUEUE_PROGRESS };
  #preview: string | null = null;
  /** Counts progress and previews of a running job, which prove a job ran while a read was out. */
  #liveSignals = 0;
  #reading = false;
  #again = false;
  #started = false;

  constructor(
    private readonly api: ComfyQueueApi,
    private readonly report: (error: unknown) => void,
    /** Name a node of the running workflow for the person, or null when it is not on the page. */
    private readonly nodeName: (nodeId: string) => string | null = () => null,
    private readonly urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL,
  ) {}

  /** The latest snapshot, for a view that opens between changes. */
  get snapshot(): QueueSnapshot {
    return this.#snapshot;
  }

  /** Follow ComfyUI's queue until the returned function is called. */
  subscribe(listener: (snapshot: QueueSnapshot) => void): () => void {
    this.#listeners.add(listener);
    if (!this.#started) {
      this.#started = true;
      for (const type of REFRESH_EVENTS) this.api.addEventListener(type, this.#onRefresh);
      this.api.addEventListener('progress_state', this.#onProgress);
      this.api.addEventListener('b_preview_with_metadata', this.#onPreview);
      void this.refresh();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0 || !this.#started) return;
      this.#started = false;
      for (const type of REFRESH_EVENTS) this.api.removeEventListener(type, this.#onRefresh);
      this.api.removeEventListener('progress_state', this.#onProgress);
      this.api.removeEventListener('b_preview_with_metadata', this.#onPreview);
      this.#forgetPreview();
    };
  }

  /** Read ComfyUI's jobs again; overlapping requests collapse into one further read. */
  async refresh(): Promise<void> {
    if (this.#reading) {
      this.#again = true;
      return;
    }
    this.#reading = true;
    try {
      do {
        this.#again = false;
        const signals = this.#liveSignals;
        const [active, history] = await Promise.all([
          this.#list(ACTIVE_COMFY_JOBS),
          this.#list(FINISHED_COMFY_JOBS),
        ]);
        const records = [...active, ...history];
        await this.#learnNames(records);
        const jobs = records.flatMap((record) => this.#job(record));
        // A listing read before the job started cannot outrank the progress or picture it sent since;
        // the event that ends the job starts another read.
        const running =
          jobs.some((job) => job.status === 'running') || this.#liveSignals !== signals;
        // Once nothing runs, what was said about the last job must not sit on the next one.
        if (!running) this.#forgetPreview();
        this.#publish({ jobs, progress: running ? this.#snapshot.progress : NO_QUEUE_PROGRESS });
      } while (this.#again);
    } catch (error: unknown) {
      this.report(error);
    } finally {
      this.#reading = false;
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
            this.report(error);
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

  /** Total progress is the share of the job's nodes that are done, counting a node part way. */
  #progress(event: Event): void {
    const detail: unknown = Reflect.get(event, 'detail');
    const nodes = isRecord(detail) && isRecord(detail.nodes) ? Object.entries(detail.nodes) : [];
    if (nodes.length === 0) return;
    this.#liveSignals += 1;
    let done = 0;
    let node: string | null = null;
    let nodePercent: number | null = null;
    for (const [id, state] of nodes) {
      if (!isRecord(state)) continue;
      const max = number(state.max) ?? 0;
      const share = max > 0 ? Math.min(1, Math.max(0, (number(state.value) ?? 0) / max)) : null;
      if (state.state === 'finished') done += 1;
      else if (state.state === 'running') {
        done += share ?? 0;
        if (node === null) {
          const shown = typeof state.display_node_id === 'string' ? state.display_node_id : id;
          node = this.nodeName(shown) ?? this.nodeName(id);
          nodePercent = share === null ? null : Math.round(share * 100);
        }
      }
    }
    const percent = Math.round((done / nodes.length) * 100);
    const last = this.#snapshot.progress;
    if (percent === last.percent && node === last.node && nodePercent === last.nodePercent) return;
    this.#publish({ ...this.#snapshot, progress: { ...last, percent, node, nodePercent } });
  }

  /** Show the picture ComfyUI sends while the running job forms. */
  #previewed(event: Event): void {
    const detail: unknown = Reflect.get(event, 'detail');
    const blob = isRecord(detail) ? detail.blob : null;
    if (!(blob instanceof Blob)) return;
    this.#liveSignals += 1;
    const url = this.urls.createObjectURL(blob);
    this.#forgetPreview();
    this.#preview = url;
    this.#publish({
      ...this.#snapshot,
      progress: { ...this.#snapshot.progress, previewUrl: url },
    });
  }

  #forgetPreview(): void {
    if (this.#preview !== null) this.urls.revokeObjectURL(this.#preview);
    this.#preview = null;
  }

  #publish(snapshot: QueueSnapshot): void {
    this.#snapshot = snapshot;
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
