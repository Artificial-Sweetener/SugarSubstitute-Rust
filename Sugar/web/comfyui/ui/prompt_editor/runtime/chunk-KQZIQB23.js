import {
  markPromptResizeRow
} from "./chunk-GPO32ROX.js";

// frontend/comfyui/ui/workflow/domain/WorkflowView.ts
var MIN_PROMPT_HEIGHT = 128;
var MAX_PROMPT_HEIGHT = 16384;

// frontend/comfyui/ui/prompt_editor/runtime/PromptFieldSize.ts
var AUTO_LIMIT = 320;
var PromptFieldSize = class {
  constructor(element, layout, label, memory) {
    this.element = element;
    this.layout = layout;
    this.memory = memory;
    const handle = this.#handle = element.ownerDocument.createElement("div");
    handle.className = "sc-prompt-resize";
    handle.tabIndex = 0;
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-orientation", "horizontal");
    handle.setAttribute("aria-valuemin", String(MIN_PROMPT_HEIGHT));
    handle.title = "Drag to resize. Double-click or press Home to fit text.";
    this.setLabel(label);
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || this.#drag) return;
      event.stopPropagation();
      event.preventDefault();
      const height = this.#height ?? MIN_PROMPT_HEIGHT;
      const scale = element.getBoundingClientRect().height / height || 1;
      handle.setPointerCapture(event.pointerId);
      this.#drag = {
        pointer: event.pointerId,
        y: event.clientY,
        scale,
        height,
        previous: this.#manual
      };
    });
    handle.addEventListener("pointermove", (event) => {
      const drag = this.#drag;
      if (drag?.pointer !== event.pointerId) return;
      event.stopPropagation();
      this.#size(drag.height + (event.clientY - drag.y) / drag.scale);
    });
    handle.addEventListener("pointercancel", (event) => {
      if (this.#drag?.pointer !== event.pointerId) return;
      this.#size(this.#drag.previous);
      this.#drag = null;
    });
    handle.addEventListener("lostpointercapture", (event) => {
      const drag = this.#drag;
      if (drag?.pointer !== event.pointerId) return;
      this.#drag = null;
      if (this.#manual !== drag.previous) this.memory?.record(this.#manual);
    });
    handle.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      this.#commit(null);
    });
    handle.addEventListener("keydown", (event) => {
      if (!["ArrowUp", "ArrowDown", "Home"].includes(event.key)) return;
      event.stopPropagation();
      event.preventDefault();
      const step = event.shiftKey ? 1 : 16;
      if (this.#drag) return;
      this.#commit(
        event.key === "Home" ? null : (this.#height ?? MIN_PROMPT_HEIGHT) + (event.key === "ArrowDown" ? step : -step)
      );
    });
    element.style.minHeight = element.style.height = String(MIN_PROMPT_HEIGHT) + "px";
    element.append(handle);
    const saved = memory?.read();
    if (saved != null) this.#size(saved);
    this.#unsubscribe = memory?.subscribe(() => {
      if (!this.#drag) this.#size(memory.read());
    });
  }
  #handle;
  #unsubscribe;
  #automatic = MIN_PROMPT_HEIGHT;
  #manual = null;
  #height = null;
  #drag = null;
  #row = null;
  /** The native row is known only after the editor has been inserted or relocated. */
  placed() {
    this.#row = markPromptResizeRow(this.#row, this.element);
  }
  /** Stop listening for desktop adoption when the document is retired. */
  dispose() {
    this.#drag = null;
    this.#row = markPromptResizeRow(this.#row, null);
    this.#unsubscribe?.();
  }
  /** Reset also clears a manual preference whose height happens to match auto-fit. */
  #commit(height) {
    this.#size(height);
    this.memory?.record(this.#manual);
  }
  /** Follow the same node title as the editable document. */
  setLabel(label) {
    this.#handle.setAttribute("aria-label", "Resize " + label);
  }
  /** Text growth affects auto-fit only, including when a drag exceeds the automatic limit. */
  measure(contentHeight) {
    this.#automatic = Math.min(AUTO_LIMIT, Math.ceil(contentHeight));
    this.#size(this.#manual);
  }
  /** Publish one allocation to the DOM and the presentation geometry owner. */
  #size(manual) {
    this.#manual = manual === null ? null : Math.min(MAX_PROMPT_HEIGHT, Math.max(MIN_PROMPT_HEIGHT, Math.round(manual)));
    const height = this.#manual ?? Math.max(MIN_PROMPT_HEIGHT, this.#automatic);
    if (height === this.#height) return;
    this.#height = height;
    this.element.style.height = String(height) + "px";
    this.#handle.setAttribute("aria-valuenow", String(height));
    this.#handle.setAttribute("aria-valuetext", String(height) + " pixels");
    this.layout(height);
  }
};
function sizePromptEditor(element, options) {
  element.style.width = "100%";
  element.style.position = "relative";
  if (!options.document)
    return new PromptFieldSize(element, options.layout, options.label, options.heightMemory);
  element.classList.add("sc-prompt-document");
  element.style.minHeight = "0";
  element.style.height = "100%";
  return null;
}

export {
  PromptFieldSize,
  sizePromptEditor
};
