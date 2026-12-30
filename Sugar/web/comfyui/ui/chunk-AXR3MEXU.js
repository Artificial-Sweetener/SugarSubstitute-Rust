// frontend/comfyui/ui/canvas_editing/presentation/CanvasEditKeyboard.ts
import { claimKey, keyClaimed } from "./core/ClaimedKeys.js";

// frontend/comfyui/ui/canvas_editing/domain/CanvasEditKeys.ts
var NUDGES = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1]
};
function canvasEditKeyIntent(key, state, surface) {
  const history = canvasHistoryCommand(key);
  if (surface.kind === "coverage") {
    if (key.phase === "down" && key.key === "Escape") return { kind: "close-coverage" };
    return history ? { kind: "withheld" } : null;
  }
  if (key.key === " " && !key.ctrl && !key.meta && !key.alt)
    return { kind: "command", command: { type: "navigation", held: key.phase === "down" } };
  if (surface.kind === "modify") {
    if (history) return { kind: "withheld" };
    if (key.phase !== "down") return null;
    if (key.key === "Escape") return { kind: "cancel-modify" };
    return key.key === "Enter" ? { kind: "apply-modify" } : null;
  }
  if (key.phase !== "down") return null;
  const command = history ?? plainCommand(key, state);
  return command ? { kind: "command", command } : null;
}
function canvasHistoryCommand(key) {
  if (!(key.ctrl || key.meta) || key.alt) return null;
  const letter = key.key.toLowerCase();
  if (letter === "z") return { type: "history", action: key.shift ? "redo" : "undo" };
  if (letter === "y" && !key.shift) return { type: "history", action: "redo" };
  return null;
}
function plainCommand(key, state) {
  if (key.ctrl || key.meta || key.alt) return null;
  if (key.key === "Enter") return { type: "commit" };
  if (key.key === "Escape") return { type: "cancel" };
  if (key.key === "Delete") return state.selection ? { type: "selection", action: "clear" } : null;
  const nudge = NUDGES[key.key];
  if (!nudge || !nudges(state)) return null;
  const step = key.shift ? 10 : 1;
  return { type: "nudge", dx: nudge[0] * step, dy: nudge[1] * step };
}
function nudges(state) {
  return state.tool === "move" || state.session?.kind === "move" || state.session?.kind === "transform";
}

// frontend/comfyui/ui/canvas_editing/presentation/CanvasEditKeyboard.ts
var TEXT_ENTRY = 'input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]),textarea,select,[contenteditable]:not([contenteditable="false"])';
var CanvasEditKeyboard = class {
  constructor(document, scope, chrome, target) {
    this.document = document;
    this.scope = scope;
    this.chrome = chrome;
    this.target = target;
    this.#window = document.defaultView;
    document.addEventListener("keydown", this.#down, true);
    document.addEventListener("keyup", this.#up, true);
    this.#window?.addEventListener("blur", this.#blur);
  }
  #window;
  /** A Space press the canvas took, whose release it must also take. */
  #holding = false;
  dispose() {
    this.document.removeEventListener("keydown", this.#down, true);
    this.document.removeEventListener("keyup", this.#up, true);
    this.#window?.removeEventListener("blur", this.#blur);
  }
  #down = (event) => this.#route(event, "down");
  #up = (event) => this.#route(event, "up");
  #blur = () => {
    this.#holding = false;
    this.target()?.releaseNavigation();
  };
  #route(event, phase) {
    const target = this.target();
    if (!target || event.isComposing || keyClaimed(event)) return;
    const key = {
      phase,
      key: event.key,
      ctrl: event.ctrlKey,
      meta: event.metaKey,
      shift: event.shiftKey,
      alt: event.altKey
    };
    if (event.defaultPrevented && !canvasHistoryCommand(key)) return;
    const space = event.key === " ";
    const releasing = phase === "up" && space && this.#holding;
    if (!releasing && !(this.#focused() && this.#admits(event))) return;
    const consumed = target.key(key);
    if (space) this.#holding = phase === "down" && consumed;
    if (consumed) claimKey(event);
  }
  /** Report whether keyboard focus rests in the canvas attachment or on no element. */
  #focused() {
    const active = this.document.activeElement;
    return !active || active === this.document.body || active === this.document.documentElement || this.scope.contains(active);
  }
  /**
   * Leave typing to text fields and activation keys to the chrome's own controls.
   *
   * Within the editing chrome Esc always reaches the canvas. Its amount fields also pass Enter
   * and keep every other key for typing. Its buttons keep Enter, Space and the arrows for their
   * own activation and pass the Ctrl shortcuts. Outside text entry every shortcut applies.
   */
  #admits(event) {
    const origin = event.target;
    if (!(origin instanceof Element)) return true;
    const typing = origin.closest(TEXT_ENTRY) !== null;
    if (!this.chrome.contains(origin)) return !typing;
    if (event.key === "Escape") return true;
    return typing ? event.key === "Enter" : event.ctrlKey || event.metaKey;
  }
};

export {
  canvasEditKeyIntent,
  CanvasEditKeyboard
};
