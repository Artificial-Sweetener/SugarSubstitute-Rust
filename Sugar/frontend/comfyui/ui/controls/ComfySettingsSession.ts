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
/** Bind Settings projections to one verified document and Vue application at a time. */
import type { ComfyVueRenderRuntime } from '../surface/ComfyRuntimeFunctions.js';
import { mountedVueApplication, vueMountById } from '../core/ComfyVueMount.js';
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import {
  loadComfySettingsSelectComponent,
  loadComfySettingsTagEntryComponents,
  type ComfySettingsSelectComponent,
  type ComfySettingsTagEntryComponents,
} from '../surface/ComfySettingsComponents.js';
import { loadComfyVueRenderRuntime } from '../surface/ComfyRuntimeModuleLoader.js';
import { findComfyNodeCardProvisions, findComfyVueAppContext } from '../surface/ComfyVueTree.js';
import { comfyRuntimeDiscovery } from '../surface/ComfyRuntimeDiscovery.js';

export interface ComfySettingsSelectMount<Props> {
  update(props: Props): void;
  unmount(): void;
}

interface ComfySettingsMountRuntime {
  appContext: UnknownRecord;
  vue: ComfyVueRenderRuntime;
}

interface ComfySettingsSelectRuntime extends ComfySettingsMountRuntime {
  select: ComfySettingsSelectComponent;
}

interface ComfySettingsTagEntryRuntime extends ComfySettingsMountRuntime {
  tagEntry: ComfySettingsTagEntryComponents;
}

/** Share only operations from one loaded application and its installed module entry. */
class SettingsSession {
  readonly app: unknown;
  readonly ready: AbortSignal;
  readonly entry: HTMLScriptElement;
  readonly url: string;
  #mount?: Promise<ComfySettingsMountRuntime>;
  #select?: Promise<ComfySettingsSelectRuntime>;
  #tags?: Promise<ComfySettingsTagEntryRuntime>;

  /** Require a mounted owner before any request is made. */
  constructor(
    private readonly documentRef: Document,
    private readonly root: HTMLElement,
  ) {
    this.app = mountedVueApplication(root);
    this.ready = comfyRuntimeReadiness(documentRef);
    this.url = comfyRuntimeDiscovery(documentRef).entry;
    const entry = Array.from(documentRef.scripts).find(
      (script) => script.type === 'module' && script.src === this.url,
    );
    if (!entry) throw new Error('The installed Settings entry is unavailable.');
    this.entry = entry;
  }
  /** Check handles only. A warm update must never walk the page or module graph. */
  current(): boolean {
    return (
      !this.ready.aborted &&
      this.entry.isConnected &&
      this.entry.src === this.url &&
      this.entry.type === 'module' &&
      vueMountById(this.documentRef) === this.root &&
      mountedVueApplication(this.root) === this.app
    );
  }
  /** Keep failures local to one operation until the installed generation changes. */
  select() {
    return (this.#select ??= Promise.all([
      this.#runtime(),
      loadComfySettingsSelectComponent(this.documentRef),
    ]).then(([runtime, select]) => ({ ...runtime, select })));
  }
  /** Share the tag family independently from the single select. */
  tags() {
    return (this.#tags ??= Promise.all([
      this.#runtime(),
      loadComfySettingsTagEntryComponents(this.documentRef),
    ]).then(([runtime, tagEntry]) => ({ ...runtime, tagEntry })));
  }
  /** Use the current tooltip provider only after the installed Vue has been verified. */
  #runtime() {
    return (this.#mount ??= loadComfyVueRenderRuntime(this.documentRef).then((vue) => {
      const context = this.current() ? findComfyVueAppContext(this.root) : null;
      if (!context) throw new Error('Comfy Vue application context was not found.');
      const provides = findComfyNodeCardProvisions(this.root);
      return { vue, appContext: provides ? { ...context, provides } : context };
    }));
  }
}

const sessions = new WeakMap<AbortSignal, SettingsSession>();
const mounts = new WeakMap<HTMLElement, () => void>();
/** Mount one installed control and provide a race-safe unmount handle. */
export function mountInstalledSettings<Props, Runtime extends ComfySettingsMountRuntime>(
  documentRef: Document,
  target: HTMLElement,
  initialProps: Props,
  loadRuntime: (session: SettingsSession) => Promise<Runtime>,
  createVNode: (runtime: Runtime, props: Props, current: () => boolean) => unknown,
): ComfySettingsSelectMount<Props> {
  mounts.get(target)?.();

  let props = initialProps;
  let revision = 0;
  let failed = false;
  let session: SettingsSession | undefined;
  let ready: AbortSignal | undefined;
  let renderer: ComfyVueRenderRuntime | undefined;
  const owns = () => mounts.get(target) === unmount;
  const release = () => {
    revision++;
    failed = false;
    ready?.removeEventListener('abort', replace);
    ready = undefined;
    session = undefined;
    const previous = renderer;
    renderer = undefined;
    previous?.render(null, target);
  };
  const unmount = () => {
    if (!owns()) return;
    mounts.delete(target);
    release();
  };
  const replace = () => {
    release();
    queueMicrotask(() => {
      if (!owns()) return;
      if (target.isConnected) render();
      else unmount();
    });
  };
  const render = () => {
    if (!owns()) return;
    if (session && !session.current()) release();
    if (failed) return;
    if (!ready) {
      ready = comfyRuntimeReadiness(documentRef);
      ready.addEventListener('abort', replace, { once: true });
    }
    const requested = ++revision;
    const commit = async () => {
      if (target.ownerDocument !== documentRef || documentRef !== globalThis.document)
        throw new Error('Wrong Settings document.');
      if (!session) {
        const root = vueMountById(documentRef);
        if (!root || !findComfyVueAppContext(root)) {
          target.dataset.comfySettingsControlState = 'unavailable';
          return;
        }
        const known = sessions.get(comfyRuntimeReadiness(documentRef));
        session = known?.current() ? known : new SettingsSession(documentRef, root);
        sessions.set(session.ready, session);
      }
      const source = session;
      const runtime = await loadRuntime(source);
      if (!owns() || requested !== revision) return;
      if (!target.isConnected || target.ownerDocument !== documentRef) return unmount();
      if (!source.current()) return replace();
      const current = () =>
        !failed &&
        owns() &&
        session === source &&
        source.current() &&
        target.isConnected &&
        target.ownerDocument === documentRef;
      const vnode = createVNode(runtime, props, current);
      if (!isRecord(vnode)) throw new TypeError('Comfy Settings select returned an invalid VNode.');
      vnode.appContext = runtime.appContext;
      delete target.dataset.comfySettingsControlState;
      renderer = runtime.vue;
      runtime.vue.render(vnode, target);
    };
    void commit().catch((error: unknown) => {
      if (!owns() || requested !== revision) return;
      if (session && !session.current()) return replace();
      if (!target.isConnected) return unmount();
      failed = true;
      const previous = renderer;
      renderer = undefined;
      previous?.render(null, target);
      target.dataset.comfySettingsControlState = 'unavailable';
      console.error('[SugarCubes] Unable to mount Comfy Settings select.', error);
    });
  };
  mounts.set(target, unmount);
  render();
  return {
    update: (nextProps) => {
      props = nextProps;
      render();
    },
    unmount,
  };
}
