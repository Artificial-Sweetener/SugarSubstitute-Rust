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
/** Share the component and active renderer between mounted clients of one Comfy application. */
import {
  loadComfyNativeNodeComponent,
  loadComfyVueRuntime,
  type ComfyVueRuntime,
} from './ComfyRuntimeModuleLoader.js';
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';
import { currentComfyNodeHost } from './ComfyNodeStateStore.js';
import { findComfyFrontendEntry } from './ComfyFrontendModuleGraph.js';
import type { UnknownRecord } from '../types/common.js';

/** Coalesce one component and one runtime flight, including failure, per host generation. */
export class ComfyNativeNodeAssets {
  #component: Promise<UnknownRecord> | null = null;
  #runtime: Promise<ComfyVueRuntime> | null = null;
  #users = 0;
  #retired = false;

  constructor(
    private readonly loadComponent: () => Promise<UnknownRecord>,
    private readonly loadRuntime: () => Promise<ComfyVueRuntime>,
    private readonly current: () => boolean = () => true,
  ) {}

  /** Test host identity without searching modules or visiting the render tree. */
  get active(): boolean {
    return !this.#retired && this.current();
  }

  /** Share the pure component across renderer lifetimes. */
  component(): Promise<UnknownRecord> {
    if (!this.active) return Promise.reject(new Error('Comfy component was retired.'));
    return (this.#component ??= this.loadComponent().then((value) => {
      if (!this.active) throw new Error('Comfy component acquisition was superseded.');
      return value;
    }));
  }

  /** Retain the live layout subscriber only while there are renderer clients. */
  retain(): void {
    this.#users++;
  }

  /** Drop a successful layout subscriber independently of the immutable component. */
  release(): void {
    if (!this.#users || --this.#users) return;
    this.#releaseRuntime();
  }

  /** Unhook store writes and fail closed on late completions. */
  retire(): void {
    this.#retired = true;
    this.#releaseRuntime();
    this.#component = null;
  }

  #releaseRuntime(): void {
    const pending = this.#runtime;
    if (!pending) return;
    void pending.then(
      (runtime) => {
        if (this.#runtime !== pending || (this.#users && !this.#retired)) return;
        this.#runtime = null;
        runtime.requestSlotLayoutSync.dispose?.();
      },
      () => undefined,
    );
  }

  /** Never use a new store with the previous application's component. */
  runtime(): Promise<ComfyVueRuntime> {
    if (!this.active) return Promise.reject(new Error('Comfy runtime was retired.'));
    return (this.#runtime ??= this.loadRuntime().then((runtime) => {
      if (!this.active) {
        runtime.requestSlotLayoutSync.dispose?.();
        throw new Error('Comfy renderer acquisition was superseded.');
      }
      return runtime;
    }));
  }
}

interface RuntimeGeneration {
  entry: string | null;
  assets: ComfyNativeNodeAssets;
  retire(): void;
}

const applications = new WeakMap<Document, RuntimeGeneration>();

/** Scope the runtime, failures and cleanup to the entry, root, application and node store. */
export function comfyNativeNodeAssets(document: Document): ComfyNativeNodeAssets {
  const previous = applications.get(document);
  const entry = findComfyFrontendEntry(document);
  const script = Array.from(document.scripts).find((node) => node.src === entry);
  const currentHost = currentComfyNodeHost(document);
  const ready = comfyRuntimeReadiness(document);
  if (previous?.assets.active && previous.entry === entry) return previous.assets;
  previous?.retire();
  const current = () =>
    !ready.aborted && (!script || (script.isConnected && script.src === entry)) && currentHost();
  const assets = new ComfyNativeNodeAssets(
    () => loadComfyNativeNodeComponent(document),
    () => loadComfyVueRuntime(document),
    current,
  );
  const retire = () => {
    ready.removeEventListener('abort', retire);
    assets.retire();
    if (applications.get(document)?.assets === assets) applications.delete(document);
  };
  ready.addEventListener('abort', retire, { once: true });
  applications.set(document, { assets, entry, retire });
  return assets;
}
