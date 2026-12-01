import {
  parsePrompt
} from "../chunk-6OBOTKVC.js";

// frontend/comfyui/ui/graph/ComfyWidgetValue.ts
function currentComfyWidgetValue(widget) {
  return widget.value;
}
function hasCurrentComfyWidgetText(widget) {
  return typeof widget.value === "string";
}

// frontend/comfyui/ui/graph/ComfyNodeType.ts
function comfyWorkflowNodeType(node) {
  return node.type ?? node.class_type;
}

// frontend/comfyui/ui/graph/ComfyNodeWidgets.ts
function comfyWidgetName(widget) {
  return widget.name;
}
function comfyNodeWidgets(node) {
  return node.widgets;
}
function findComfyNodeWidget(node, name) {
  return comfyNodeWidgets(node)?.find(
    (widget) => comfyWidgetName(widget) === (typeof name === "function" ? name() : name)
  );
}

// frontend/comfyui/ui/input_canvas/infrastructure/ComfyRegionalPrompts.ts
import { regionalPromptDemand } from "../domain/RegionalPromptDemand.js";
var PROMPT_HOPS = 3;
var PROMPT_NODE = "PrimitiveStringMultiline";
function readRegionalPrompts(topology, mask, node) {
  const incoming = /* @__PURE__ */ new Map();
  for (const edge of topology.edges) {
    const sources = incoming.get(edge.target) ?? [];
    sources.push(edge.source);
    incoming.set(edge.target, sources);
  }
  const consumers = topology.edges.filter((edge) => edge.source === mask && edge.type === "MASK").map((edge) => edge.target);
  const prompts = [], seen = /* @__PURE__ */ new Set([mask]);
  let frontier = [...new Set(consumers)];
  for (let hop = 0; hop < PROMPT_HOPS && frontier.length; hop++) {
    const next = [];
    for (const target of frontier)
      for (const source of incoming.get(target) ?? []) {
        if (seen.has(source)) continue;
        seen.add(source);
        const live = node(source);
        if ((live == null ? void 0 : comfyWorkflowNodeType(live)) === PROMPT_NODE) {
          if (live) prompts.push({ path: source, node: live });
        } else next.push(source);
      }
    frontier = next;
  }
  return {
    demand: regionalPromptDemand(
      prompts.map(({ path, node: node2 }) => ({
        path,
        separators: parsePrompt(promptField(node2)?.value ?? "").regions.separators.map(
          (separator) => separator.name
        )
      }))
    ),
    nodes: prompts.map(({ node: node2 }) => node2)
  };
}
function promptField(node) {
  for (const name of ["value", "text"]) {
    const widget = findComfyNodeWidget(node, name);
    if (widget && hasCurrentComfyWidgetText(widget))
      return { widget, value: currentComfyWidgetValue(widget) };
  }
  return null;
}
export {
  promptField,
  readRegionalPrompts
};
