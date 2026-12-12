// frontend/comfyui/ui/prompt_editor/runtime/SugarPromptMenu.ts
import { menuSurface } from "../../menus/MenuDispatcher.js";
import { ContextMenu } from "../../menus/ContextMenu.js";
var SugarPromptMenu = class {
  /**
   * Bind focus return and observable command failures to one editor lifetime. `loraMenu` gives
   * the rows about the LoRA whose banner the menu opened on, the same ones every model surface
   * shows. `presented` hears each time the menu opens and closes.
   */
  constructor(root, failed, loraMenu, presented = () => void 0, loraFilter = () => null, surface = root, anchor = () => void 0) {
    this.failed = failed;
    this.loraMenu = loraMenu;
    this.presented = presented;
    this.loraFilter = loraFilter;
    this.surface = surface;
    this.anchor = anchor;
    this.#root = root;
    this.#menu = new ContextMenu(root.ownerDocument);
  }
  #menu;
  #root;
  #publication = null;
  #running = 0;
  /** Include the editor padding and gutter without capturing child text controls. */
  bind(open) {
    return menuSurface(this.surface, (event, root, key) => {
      if (event.target instanceof Element && event.target.closest("input,textarea,button,.cm-tooltip"))
        return;
      if (open(event, root, key)) event.preventDefault();
    });
  }
  /** Map literal domain entries without changing source or reconstructing commands. */
  show(menu, activate, dismiss) {
    this.anchor(menu.anchor.left, menu.anchor.bottom);
    const publication = {};
    this.#publication = publication;
    const entries = (items) => items.map((item) => {
      if (item.kind === "separator") return { label: "", separator: true };
      if (item.kind === "submenu") return { label: item.label, children: entries(item.children) };
      if (item.kind === "heading") return { label: item.label, section: true };
      if (item.kind === "disabled")
        return {
          label: item.label,
          disabled: true,
          ..."title" in item ? { reason: item.title } : {},
          ..."shortcut" in item && typeof item.shortcut === "string" ? { shortcut: item.shortcut } : {}
        };
      return {
        label: item.label,
        ...item.kind === "text" ? { shortcut: item.shortcut } : {},
        ...item.kind === "rich-rendering" ? { checked: item.checked, selection: "multiple" } : {},
        select: () => {
          this.#running++;
          const failed = (cause) => this.failed(
            cause,
            item.kind === "rich-rendering" ? "Rich prompt rendering could not be changed. Reopen the menu and try again." : "Reopen the prompt menu and try again."
          );
          void activate(item).then((accepted) => {
            if (!accepted) failed(new Error("The prompt action is no longer available."));
          }, failed).finally(() => {
            this.#running--;
            if (!this.#running && !this.#menu.isOpen()) this.presented(false);
          });
        }
      };
    });
    const lora = menu.actions?.kind === "inline" && menu.actions.resource.resolution === "found" ? this.loraMenu(menu.actions.resource.model.backendValue) : [];
    const own = entries(menu.items);
    const filter = this.loraFilter();
    const models = filter ? [filter, ...lora] : lora;
    this.#menu.open({
      label: "Prompt actions",
      entries: models.length ? [...own, { label: "", separator: true }, ...models] : own,
      anchor: { kind: "pointer", x: menu.anchor.left, y: menu.anchor.bottom },
      focusReturn: this.#root.querySelector(".cm-content"),
      returnFocusOnSelect: false,
      attributes: { "data-sc-prompt-menu": "" },
      closed: () => {
        queueMicrotask(() => {
          if (this.#publication !== publication) return;
          if (!this.#running) this.presented(false);
          dismiss();
        });
      }
    });
    this.presented(true);
  }
  /** Clear presentation without retiring a replacement native invocation. */
  hide() {
    if (this.#publication && !this.#running) this.presented(false);
    this.#publication = null;
    this.#menu.close();
  }
  /** Release the shared menu before the editor's DOM is removed. */
  dispose() {
    this.hide();
  }
};

export {
  SugarPromptMenu
};
