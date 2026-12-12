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
/** Compose the source-matched frame controls independently of host mounts and workflow stores. */
import { menuSurface } from '../../menus/MenuDispatcher.js';
import { toggleConsoleCommand } from '../../console/ComfyConsoleBinding.js';
import { comfyCommandIds } from '../../core/ComfyCommandIds.js';
import { createFluentIcon, type FluentIconName } from '../../core/FluentIcons.js';
import { sharedIconUrl, type SharedIconName } from '../../core/SharedElements.js';
import { createButton } from '../appearance/ControlFactory.js';
import { WorkflowTabsView, type WorkflowTabsActions } from './WorkflowTabsView.js';
import { AppOrbView } from './AppOrbView.js';
import { WorkflowTabStripLayout, FRAME_TAB_START } from './WorkflowTabStripLayout.js';
import { WorkflowTabGhost, type WorkflowTabDropTarget } from './WorkflowTabGhost.js';
import { ContextMenu, type ContextMenuEntry } from '../../menus/ContextMenu.js';
import { applyOwnedTheme } from '../appearance/ThemeService.js';
import type { CubeStackFrameControls } from '../stack/CubeStackHost.js';
import type { FrameWorkflowTab } from './ComfyFrameWorkflowAdapter.js';
import type { WorkflowSessionId } from '../../execution/domain/ExecutionIdentity.js';
import { createCubeAddIconElement } from '../CubeAddIcon.js';
import { GenerationProgressView } from './GenerationProgressView.js';
import type { WorkflowProgressSnapshot } from '../../execution/application/WorkflowProgressStore.js';

export interface SubstituteFrameViewActions {
  readonly workflows: WorkflowTabsActions;
  readonly stack: CubeStackFrameControls;
  command(id: string): void;
  /** The host's ComfyUI: whether it can be started again now, and the request to do so. */
  readonly backend: {
    readonly canRestart: boolean;
    restart(): void;
    readonly canReload: boolean;
    reload(): void;
  };
  /** ComfyUI's registered sidebar tabs, offered where its hidden strip would offer them. */
  readonly sidebar: {
    tabs(): readonly {
      readonly id: string;
      readonly title: string;
      readonly icon: string | null;
    }[];
    toggle(id: string): void;
  };
  openOverrides(trigger: HTMLElement): void;
  report(error: unknown): void;
}

/** Own frame rendering and interaction while collaborators retain all application policies. */
export class SubstituteFrameView {
  readonly element: HTMLElement;
  readonly #tabs: WorkflowTabsView;
  readonly #ghost: WorkflowTabGhost;
  readonly #orb: AppOrbView;
  readonly #menu: ContextMenu;
  readonly #overflowMenu: ContextMenu;
  readonly #stripLayout: WorkflowTabStripLayout;
  readonly #stackButton: HTMLElement;
  readonly #stackGlyph: HTMLElement;
  readonly #addGlyph: HTMLElement;
  readonly #stopStack: () => void;
  readonly #progress: GenerationProgressView;
  readonly #cluster: HTMLElement;
  #plugin = false;
  #presented: readonly FrameWorkflowTab[] = [];
  #placeNextOpened: number | null = null;
  #dark: boolean | null = null;
  #initialized = false;

  /** Create provider controls with stable child lifetimes and shared frame artwork. */
  constructor(
    private readonly document: Document,
    private readonly actions: SubstituteFrameViewActions,
  ) {
    this.element = document.createElement('header');
    this.#progress = new GenerationProgressView(document);
    this.element.className = 'sc-substitute-frame';
    this.element.setAttribute('data-sc-style-theme-root', '');
    this.#menu = new ContextMenu(document);
    this.#overflowMenu = new ContextMenu(document);
    const viewport = document.createElement('div');
    viewport.className = 'sc-workflow-strip';
    viewport.id = 'sc-workflow-strip';
    viewport.setAttribute('data-sc-scrollbar-managed', '');
    this.#tabs = new WorkflowTabsView(document, actions.workflows, viewport);
    this.#ghost = new WorkflowTabGhost(
      document,
      viewport,
      this.element,
      () => this.#tabs.tabElements,
      () => this.#tabs.widths,
    );
    // Empty space on the bar beside the tabs is tab-bar space too.
    menuSurface(this.element, (event) => {
      if (event.target === this.element) this.#tabs.offerReopen(event);
    });
    this.#orb = new AppOrbView(
      document,
      () => [
        {
          label: 'Workflow start page',
          icon: fluent('folder-open'),
          select: () => actions.command('SugarCubes.WorkflowStart'),
        },
        {
          label: 'Open workflow',
          icon: fluent('folder-open'),
          select: () => actions.command(comfyCommandIds.openWorkflow),
        },
        {
          label: 'Save',
          icon: fluent('save'),
          select: () => actions.command(comfyCommandIds.saveWorkflow),
        },
        {
          label: 'Save as',
          icon: fluent('save-edit'),
          select: () => actions.command(comfyCommandIds.saveWorkflowAs),
        },
        { label: '', separator: true },
        {
          label: 'Open Sugar Script...',
          icon: fluent('code'),
          select: () => actions.command('SugarCubes.OpenSugarScript'),
        },
        {
          label: 'Save Sugar Script',
          icon: fluent('save'),
          select: () => actions.command('SugarCubes.SaveSugarScript'),
        },
        {
          label: 'Save Sugar Script As...',
          icon: fluent('save-edit'),
          select: () => actions.command('SugarCubes.SaveSugarScriptAs'),
        },
        {
          label: 'Export to Comfy Workflow...',
          icon: fluent('arrow-export'),
          select: () => actions.command('SugarCubes.ExportComfyWorkflow'),
        },
        ...(actions.backend.canReload || actions.backend.canRestart
          ? [{ label: '', separator: true }]
          : []),
        ...(actions.backend.canReload
          ? [
              {
                label: 'Reload frontend',
                icon: fluent('arrow-clockwise'),
                select: () => actions.backend.reload(),
              },
            ]
          : []),
        ...(actions.backend.canRestart
          ? [
              {
                label: 'Restart ComfyUI',
                icon: fluent('arrow-clockwise'),
                select: () => actions.backend.restart(),
              },
            ]
          : []),
        ...sidebarEntries(actions.sidebar),
        { label: '', separator: true },
        {
          label: 'Console',
          icon: (document: Document) =>
            sharedIcon(
              document,
              this.element.getAttribute('data-console-caption') === 'open'
                ? 'console-close'
                : 'console-open',
            ),
          select: () => actions.command(toggleConsoleCommand),
        },
        {
          label: 'Extensions',
          icon: fluent('puzzle-piece'),
          select: () => actions.command(comfyCommandIds.showCustomNodesManager),
        },
        {
          label: 'Settings',
          icon: fluent('settings'),
          select: () => actions.command(comfyCommandIds.showSettings),
        },
      ],
      actions.report,
    );
    const create = this.#button('New workflow', '', () => actions.workflows.create());
    create.classList.add('sc-workflow-new');
    const plus = createFluentIcon(document, 'add', 16);
    plus.classList.add('sc-workflow-new-glyph');
    create.append(plus);
    const overflow = this.#button('More workflows', '⌄', () =>
      this.#overflowMenu.open({
        label: 'Open workflows',
        trigger: overflow,
        anchor: { kind: 'below', bounds: overflow.getBoundingClientRect() },
        entries: this.#presented.map((tab) => ({
          label: tab.title,
          checked: tab.selected,
          selection: 'single',
          select: () => actions.workflows.activate(tab.id),
        })),
      }),
    );
    overflow.classList.add('sc-workflow-overflow');
    overflow.setAttribute('aria-haspopup', 'menu');
    const previous = this.#button('Scroll workflows left', '', () => undefined);
    const next = this.#button('Scroll workflows right', '', () => undefined);
    previous.classList.add('sc-workflow-scroll', 'sc-workflow-scroll--previous');
    next.classList.add('sc-workflow-scroll');
    viewport.append(this.#tabs.element);
    this.#stripLayout = new WorkflowTabStripLayout(
      document,
      this.element,
      viewport,
      this.#tabs.element,
      { overflow, previous, next },
      (widths) => this.#tabs.resize(widths),
      () => this.#overflowMenu.close(),
      () => this.#tabs.refreshScrollLayout(),
    );
    const cluster = document.createElement('div');
    this.#cluster = cluster;
    cluster.className = 'sc-orb-actions';
    this.#stackButton = this.#button('Cube stack', '', () => {
      if (actions.stack.available) void actions.stack.activate().catch(actions.report);
    });
    menuSurface(this.#stackButton, (event) => {
      event.preventDefault();
      this.#menu.open({
        label: 'Cube stack',
        trigger: this.#stackButton,
        anchor: { kind: 'below', bounds: this.#stackButton.getBoundingClientRect() },
        entries: actions.stack.menu(),
      });
    });
    this.#stackGlyph = this.#glyph('sc-orb-stack-icon', 'panel-left.svg');
    this.#addGlyph = createCubeAddIconElement(document);
    // Fit the shared 16px cube and its 3px badge overhang to the replaced 13px stack glyph.
    Object.assign(this.#addGlyph.style, {
      position: 'absolute',
      left: '5px',
      top: '18.5px',
      transform: `scale(${String(13 / 19)})`,
      transformOrigin: 'top left',
    });
    this.#stackButton.append(this.#stackGlyph, this.#addGlyph);
    this.#stopStack = actions.stack.subscribe(() => this.#updateStack());
    this.#updateStack();
    const overrides = this.#button('Set Global Override', '', () =>
      actions.openOverrides(overrides),
    );
    overrides.setAttribute('aria-haspopup', 'menu');
    overrides.setAttribute('aria-expanded', 'false');
    const chevron = document.createElement('span');
    chevron.className = 'sc-orb-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    overrides.append(this.#glyph('sc-orb-pin-icon', 'pin.svg'), chevron);
    cluster.append(this.#stackButton, overrides);
    this.element.append(this.#orb.element, previous, viewport, next, create, overflow, cluster);
    this.element.append(this.#progress.element);
  }

  /** Refresh generation feedback independently of tab layout and focus. */
  updateProgress(snapshot: WorkflowProgressSnapshot): void {
    this.#progress.update(snapshot);
  }

  /** The tab bar as a place to drop something that opens as a workflow tab. */
  get tabDrop(): WorkflowTabDropTarget {
    return {
      hit: (x, y) => this.#ghost.hit(x, y),
      preview: (title, index) => this.#ghost.show(title, index),
      place: (index) => {
        const last = this.#presented.length - 1;
        if (index < last) this.actions.workflows.reorder(last, index);
      },
    };
  }

  /** Expose the progress tracks for reversible placement on the toolbar row's bottom edge. */
  get progressElement(): HTMLElement {
    return this.#progress.element;
  }

  /** Expose the application menu for reversible placement in the Plugin Mode toolbar. */
  get applicationMenu(): HTMLElement {
    return this.#orb.element;
  }

  /** Keep the application menu while hiding auxiliary orb actions in Plugin Mode. */
  setPluginMode(enabled: boolean): void {
    if (this.#plugin === enabled) return;
    this.#plugin = enabled;
    this.#menu.close();
    this.#cluster.hidden = enabled;
    this.element.toggleAttribute('data-plugin-mode', enabled);
    this.#orb.setPluginMode(enabled);
    this.#tabs.setOrbVisible(!enabled);
    this.#stripLayout.setLeadingInset(enabled ? 0 : FRAME_TAB_START);
  }

  /**
   * Put the next workflow that opens at tab position `index`; null withdraws the request.
   * ComfyUI opens a workflow as the last tab, so the request is met by moving that tab.
   */
  placeNextOpened(index: number | null): void {
    this.#placeNextOpened = index;
  }

  /** Retain tab identities through workflow and activity updates. */
  update(tabs: readonly FrameWorkflowTab[], unread: (id: WorkflowSessionId) => boolean): void {
    const opened = tabs.length > this.#presented.length;
    this.#presented = tabs;
    this.#tabs.update(tabs, unread, this.#initialized);
    this.#stripLayout.update(tabs);
    this.#initialized = true;
    const place = this.#placeNextOpened;
    if (!opened || place === null) return;
    this.#placeNextOpened = null;
    this.tabDrop.place(place);
  }

  /** Project the accepted palette only when it changes and let the orb retain raster variants. */
  setPalette(color: string, dark: boolean): void {
    if (dark !== this.#dark) {
      this.#dark = dark;
      this.element.dataset.colorScheme = dark ? 'dark' : 'light';
      applyOwnedTheme(this.element, dark);
    }
    void this.#orb.update(color, dark).catch(this.actions.report);
  }

  /** Release rendering subscriptions, Microsoft focus groups and transient menus together. */
  dispose(): void {
    this.#stopStack();
    this.#stripLayout.dispose();
    this.#overflowMenu.close();
    this.#menu.close();
    this.#orb.dispose();
    this.#ghost.dispose();
    this.#tabs.dispose();
    this.element.remove();
  }

  /** Present the stack owner's cart or the stack it would become, with the shared cube-chrome icon. */
  #updateStack(): void {
    const action = this.actions.stack.action;
    const compact = action === 'expand';
    const label =
      action === 'add' ? 'Add Cube' : compact ? 'Expand Cube stack' : 'Collapse Cube stack';
    this.#stackButton.setAttribute('aria-label', label);
    this.#stackButton.toggleAttribute('disabled', !this.actions.stack.available);
    this.#stackButton.title = this.actions.stack.available
      ? label
      : 'Switch to masonry to use Cube stack controls';
    if (action === 'add') {
      this.#stackButton.removeAttribute('aria-pressed');
      this.#stackButton.setAttribute('aria-haspopup', 'dialog');
    } else {
      this.#stackButton.setAttribute('aria-pressed', String(compact));
      this.#stackButton.removeAttribute('aria-haspopup');
    }
    this.#addGlyph.style.display = action === 'add' ? '' : 'none';
    this.#stackGlyph.style.display = action === 'add' ? 'none' : '';
    // The glyph shows where the button goes: the full panel expands, the outline compacts.
    const filename = compact ? 'panel-left.svg' : 'panel-left-regular.svg';
    this.#stackGlyph.style.setProperty(
      '--sc-orb-glyph',
      `url("${new URL(`../../../../orb/${filename}`, import.meta.url).href}")`,
    );
  }

  /** Load trusted packaged artwork through a theme-tinted mask. */
  #glyph(className: string, filename: string): HTMLElement {
    const glyph = this.document.createElement('span');
    glyph.className = className;
    glyph.setAttribute('aria-hidden', 'true');
    glyph.style.setProperty(
      '--sc-orb-glyph',
      `url("${new URL(`../../../../orb/${filename}`, import.meta.url).href}")`,
    );
    return glyph;
  }

  /** Give each official Fluent action a stable accessible name and explicit error boundary. */
  #button(label: string, text: string, action: () => void): HTMLElement {
    const button = createButton(this.document);
    button.className = 'sc-frame-tool';
    button.setAttribute('appearance', 'subtle');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.textContent = text;
    button.addEventListener('click', () => {
      try {
        action();
      } catch (error: unknown) {
        this.actions.report(error);
      }
    });
    return button;
  }
}

/** A menu icon from the vendored Fluent set. */
function fluent(name: FluentIconName): (document: Document) => HTMLElement {
  return (document) => createFluentIcon(document, name, 16);
}

/** A menu icon from the shared native and web artwork. */
function sharedIcon(document: Document, name: SharedIconName): HTMLElement {
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  Object.assign(icon.style, {
    display: 'inline-block',
    width: '16px',
    height: '16px',
    background: 'currentColor',
    mask: `url("${sharedIconUrl(name)}") center / contain no-repeat`,
  });
  return icon;
}

/** ComfyUI's own icon class for a sidebar tab, or a Fluent fallback when it registered none. */
function sidebarIcon(icon: string | null): (document: Document) => HTMLElement {
  return (document) => {
    if (!icon) return createFluentIcon(document, 'app-generic', 16);
    const element = document.createElement('i');
    element.className = icon;
    element.setAttribute('aria-hidden', 'true');
    Object.assign(element.style, {
      display: 'inline-block',
      width: '16px',
      height: '16px',
      fontSize: '16px',
    });
    return element;
  };
}

/**
 * Every registered sidebar tab as an entry; choosing the open one closes it. The orb menu is an
 * ordinary icon menu, so a tab's open state is not shown as a check.
 */
export function sidebarEntries(sidebar: SubstituteFrameViewActions['sidebar']): ContextMenuEntry[] {
  const tabs = sidebar.tabs();
  if (tabs.length === 0) return [];
  return [
    { label: '', separator: true },
    ...tabs.map((tab) => ({
      label: tab.title,
      icon: sidebarIcon(tab.icon),
      select: () => sidebar.toggle(tab.id),
    })),
  ];
}
