// frontend/comfyui/ui/menus/TextFieldEditMenu.ts
import { routeMenus, ownedMenuSurfaces } from "./MenuDispatcher.js";

// frontend/sugarprompt/services/src/clipboard/text-commands.ts
function textCommands(state) {
  const items = [];
  const { selected, editable, clipboard } = state;
  const locked = state.prompt ? "This prompt is read-only." : "This field is read-only.";
  function row(action, label, shortcut, enabled, reason) {
    items.push(
      enabled && !state.composing ? { kind: "text", action, label, shortcut } : {
        kind: "disabled",
        label,
        shortcut,
        title: state.composing ? "Finish composing text first." : reason
      }
    );
  }
  row("undo", "Undo", "Control+Z", editable && state.undo, !editable ? locked : "Nothing to undo.");
  row("redo", "Redo", "Control+Y", editable && state.redo, !editable ? locked : "Nothing to redo.");
  items.push({ kind: "separator" });
  const canCopy = selected && !state.private && clipboard.writable;
  const copyReason = !selected ? state.prompt ? "Select source text first." : "Select text first." : state.private ? "Password text stays private." : "Clipboard writing is unavailable.";
  row("cut", "Cut", "Control+X", editable && canCopy, editable ? copyReason : locked);
  row("copy", "Copy", "Control+C", canCopy, copyReason);
  row(
    "paste",
    "Paste",
    "Control+V",
    editable && clipboard.readable,
    !editable ? locked : "Clipboard reading is unavailable."
  );
  row(
    "select-all",
    "Select all",
    "Control+A",
    state.hasText,
    state.prompt ? "This prompt is empty." : "This field is empty."
  );
  return Object.freeze(items);
}

// frontend/comfyui/ui/menus/TextFieldEditMenu.ts
import { ContextMenu } from "./ContextMenu.js";
import { SystemClipboard } from "../core/SystemClipboard.js";
import { HOST_CAPABILITIES } from "../core/embedded/PanelRuntime.js";
var TEXT_INPUT_TYPES = /* @__PURE__ */ new Set(["text", "search", "url", "tel", "email", "password", "number"]);
var FIELD_MENU_OWNER = "data-sc-field-menu";
function plainTextField(target) {
  if (!(target instanceof Element)) return null;
  const field = target.closest("textarea, input");
  if (field instanceof HTMLTextAreaElement) return field;
  if (field instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(field.type)) return field;
  return null;
}
function textFieldEditEntries(field, clipboard, report) {
  const document = field.ownerDocument;
  const { selectionStart: start, selectionEnd: end, selectionDirection: direction, value } = field;
  const type = field.type;
  const selection = start !== null && end !== null && start !== end;
  const editable = !field.readOnly && !field.disabled;
  const history = (action) => !document.queryCommandEnabled || document.activeElement !== field || document.queryCommandEnabled(action);
  const items = textCommands({
    prompt: false,
    selected: selection,
    editable,
    composing: composing.has(field),
    hasText: !!value,
    private: type === "password",
    undo: history("undo"),
    redo: history("redo"),
    clipboard: clipboard.textCapabilities()
  });
  const current = () => field.isConnected && !field.disabled && !composing.has(field) && field.value === value && field.type === type && field.readOnly === !editable && field.selectionStart === start && field.selectionEnd === end && field.selectionDirection === direction;
  const run = async (action) => {
    if (!current()) return;
    field.focus({ preventScroll: true });
    if (!current() || document.activeElement !== field) return;
    if (action === "select-all") {
      field.select();
      return;
    }
    if (action === "cut" || action === "copy") {
      if (start === null || end === null || type === "password") return;
      await clipboard.writeText(value.slice(start, end));
      if (action === "copy") return;
    }
    const text = action === "paste" ? await clipboard.readText() : void 0;
    if (!current() || document.activeElement !== field || field.readOnly) return;
    const command = action === "paste" ? "insertText" : action === "cut" ? "delete" : action;
    if (!document.execCommand(command, false, text))
      throw new Error("The browser declined the text command.");
  };
  return items.map((item) => {
    if (item.kind === "separator") return { label: "", separator: true };
    const { label, shortcut } = item;
    if (item.kind === "disabled") return { label, shortcut, disabled: true, reason: item.title };
    return {
      label,
      shortcut,
      select: () => {
        void run(item.action).catch(report);
      }
    };
  });
}
var composing = /* @__PURE__ */ new WeakSet();
var TextFieldEditMenu = class {
  /** Bind one document, the host's declaration and the failure boundary. */
  constructor(document, host, report) {
    this.document = document;
    this.host = host;
    this.report = report;
    this.#menu = new ContextMenu(document);
    this.#clipboard = new SystemClipboard(document);
  }
  #menu;
  #clipboard;
  #active = false;
  #releaseMenu;
  #releaseBackground;
  /** Start answering right-clicks on text fields. */
  setup() {
    if (this.#active) return;
    this.#active = true;
    this.document.addEventListener("compositionstart", this.#composition, true);
    this.document.addEventListener("compositionend", this.#composition, true);
    this.#releaseMenu = routeMenus(this.document, "field", this.#open);
    this.#releaseBackground = routeMenus(this.document, "background", (event, element) => {
      if (element.closest(ownedMenuSurfaces)) event.preventDefault();
    });
  }
  /** Stop answering and close an open menu. */
  dispose() {
    this.#active = false;
    this.document.removeEventListener("compositionstart", this.#composition, true);
    this.document.removeEventListener("compositionend", this.#composition, true);
    this.#releaseMenu?.();
    this.#releaseBackground?.();
    this.#menu.close();
  }
  #composition = (event) => {
    const field = plainTextField(event.target);
    if (!field) return;
    if (event.type === "compositionstart") composing.add(field);
    else composing.delete(field);
  };
  #open = (event) => {
    if (event.defaultPrevented) return;
    const field = plainTextField(event.target);
    if (!field || field.closest(`[${FIELD_MENU_OWNER}]`)) return;
    const everywhere = this.host.read()?.declares(HOST_CAPABILITIES.textMenus) === true;
    if (!everywhere && !field.closest(ownedMenuSurfaces)) return;
    event.preventDefault();
    event.stopPropagation();
    this.#menu.open({
      label: "Text actions",
      entries: textFieldEditEntries(field, this.#clipboard, this.report),
      anchor: { kind: "pointer", x: event.clientX, y: event.clientY },
      trigger: field
    });
  };
};
export {
  FIELD_MENU_OWNER,
  TextFieldEditMenu,
  plainTextField,
  textFieldEditEntries
};
