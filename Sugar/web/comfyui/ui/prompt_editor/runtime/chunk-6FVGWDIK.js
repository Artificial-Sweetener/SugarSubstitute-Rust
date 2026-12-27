import {
  promptLineGutterCss
} from "./chunk-OKYT324Q.js";

// frontend/comfyui/ui/core/ComfyNodeCardLandmarks.ts
var COMFY_NODE_CARD = ".lg-node";
var COMFY_NODE_ID_ATTRIBUTE = "data-node-id";
var COMFY_NODE_ID_SELECTOR = `[${COMFY_NODE_ID_ATTRIBUTE}]`;
var COMFY_WIDGET_GRID_ID_ATTRIBUTE = "data-widgets-grid-node-id";
var COMFY_WIDGET_GRID_ID_SELECTOR = `[${COMFY_WIDGET_GRID_ID_ATTRIBUTE}]`;
var COMFY_IDENTIFIED_NODE_CARD = `${COMFY_NODE_CARD}${COMFY_NODE_ID_SELECTOR}`;
var COMFY_NODE_TITLE = '[data-testid="node-title"]';
var COMFY_NODE_TITLE_LABEL = `${COMFY_NODE_TITLE} .editable-text`;
var COMFY_NODE_TITLE_TEXT = `${COMFY_NODE_TITLE} :is(.editable-text > span, span.editable-text)`;
var innerWrapper = "node-inner-wrapper";
var COMFY_CARD_FIELDS = Object.freeze({
  label: '[data-testid="widget-layout-field-label"]',
  /** A label Comfy renders inside the field's own frame, beside its value. */
  inlineLabel: '[data-part="widget-label"]',
  /** The value Comfy renders beside an inline label, inside the same frame. */
  inlineValue: '[data-part="widget-value"]',
  list: '[data-testid="node-widgets"]',
  /** A field list holding a field that grows to fill the card. */
  expandingList: '[data-expands="true"]',
  row: '[data-testid="node-widget"]',
  body: '[data-testid^="node-body-"]',
  innerWrapper: `[data-testid="${innerWrapper}"]`,
  innerWrapperPrefix: `[data-testid^="${innerWrapper}"]`
});
var COMFY_CARD_FRAME_LAYER = `:has(> ${COMFY_CARD_FIELDS.innerWrapper})`;
var COMFY_CARD_FRAME_PATHS = Object.freeze(["", "* > "]);
var COMFY_CARD_CHIN = `${COMFY_CARD_FIELDS.innerWrapper} + *`;
var COMFY_CARD_CHIN_BUTTONS = Object.freeze([
  `${COMFY_CARD_CHIN} > button`,
  `${COMFY_CARD_FIELDS.innerWrapper} + button`
]);
var COMFY_CARD_ACTIONS = Object.freeze({
  collapse: '[data-testid="node-collapse-button"]',
  advancedInputs: '[data-testid="advanced-inputs-button"]',
  enterSubgraph: '[data-testid="subgraph-enter-button"]'
});
var COMFY_NODE_WIDGET = ".lg-node-widget";
var COMFY_NODE_SELECTED_OUTLINE = Object.freeze({
  card: ":is(.outline-node-component-outline,.outline-foreground)",
  overlay: ":is(.border-node-component-outline,.border-foreground)"
});

// frontend/comfyui/ui/prompt_editor/runtime/SugarPromptStyles.ts
var installed = /* @__PURE__ */ new WeakSet();
function installSugarPromptStyles(document) {
  if (installed.has(document)) return;
  const style = document.createElement("style");
  style.dataset.scPromptStyles = "";
  style.textContent = `
${COMFY_NODE_WIDGET} * > label:is(.sc-cube-prompt-editor ~ *, :has(~ .sc-cube-prompt-editor)) {
  display: none;
}
/* Comfy assigns a graph widget height inline. Projected cards size to their mounted editor. */
[data-cube-face-native="nodes-2"] ${COMFY_NODE_WIDGET}:has(.sc-cube-prompt-editor) {
  height: auto !important;
}
.sugarprompt-editor {
  min-height: 0;
  position: relative;
  box-sizing: border-box;
  --sugarprompt-selection-background: var(--sc-accent-selection, Highlight);
}
.sugarprompt-editor .cm-scroller { overflow-x: hidden; }
.sugarprompt-editor .cm-editor.cm-focused { outline: none; }
.sugarprompt-editor .cm-content:focus { outline: none; }
.sugarprompt-editor .cm-content {
  padding:var(--sc-editor-content-padding);
  padding-left:calc(var(--sc-editor-content-padding-left) + var(--sugarprompt-content-inset,0px));
}
.sugarprompt-editor :is(.cm-editor[data-reorder-preview="true"],.sp-reorder-preview) .sp-reorder-chip {
  outline:1px solid var(--sc-accent-indicator,var(--sc-brand-border,Highlight));
  background-color:color-mix(in srgb,var(--sc-accent-indicator,var(--sc-brand-border,Highlight)) 12%,transparent);
  border-radius:9px; box-decoration-break:clone; -webkit-box-decoration-break:clone;
}
.sugarprompt-editor :is(.cm-editor[data-reorder-preview="true"],.sp-reorder-preview) .sp-reorder-chip:is(:hover,.sp-reorder-chip-active) {
  background-color:color-mix(in srgb,var(--sc-accent-indicator,var(--sc-brand-border,Highlight)) 22%,transparent);
}
.sugarprompt-editor .sp-reorder-empty { border:none; outline:none; background:transparent; }
`;
  style.textContent += promptLineGutterCss;
  document.head.append(style);
  installed.add(document);
}

export {
  installSugarPromptStyles
};
