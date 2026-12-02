import {
  placeSegmentIndicator,
  segmentKeyTarget
} from "./chunk-UUCWULTG.js";
import {
  COMFY_WHEEL_ATTRIBUTE
} from "./chunk-MB2FTWEA.js";
import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  ref
} from "./chunk-ZMBAFDHL.js";

// frontend/comfyui/ui/output_canvas/presentation/vue/CanvasSourceSlider.ts
var CanvasSourceSlider = defineComponent({
  name: "CanvasSourceSlider",
  props: {
    sources: { type: Array, required: true },
    selectedId: { type: String, default: null },
    measuring: { type: Boolean, default: false },
    choose: { type: Function, required: true }
  },
  /** Bind keyboard navigation and indicator placement to the rendered tabs. */
  setup(props) {
    const list = ref(null);
    const indicator = ref(null);
    let observer = null;
    function place() {
      if (!indicator.value) return;
      placeSegmentIndicator(
        indicator.value,
        list.value?.querySelector('[role="tab"][aria-selected="true"]') ?? null
      );
    }
    onMounted(() => {
      place();
      if (typeof ResizeObserver === "undefined" || !list.value) return;
      observer = new ResizeObserver(place);
      observer.observe(list.value);
    });
    onUpdated(place);
    onBeforeUnmount(() => observer?.disconnect());
    function navigate(event, index) {
      const next = segmentKeyTarget(event, index, props.sources.length);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      list.value?.querySelectorAll('[role="tab"]')[next]?.focus();
      props.choose(next);
    }
    return () => {
      const known = props.sources.some((source) => source.id === props.selectedId);
      return h(
        "nav",
        {
          class: props.measuring ? "sc-output-tabs sc-output-tabs-measure" : "sc-output-tabs",
          ref: list,
          "aria-hidden": props.measuring ? "true" : void 0,
          role: "tablist",
          "aria-label": "Workflow output sources",
          [COMFY_WHEEL_ATTRIBUTE]: "true"
        },
        [
          h("span", { class: "sc-output-slider-indicator", ref: indicator, "aria-hidden": "true" }),
          ...props.sources.map((source, index) => {
            const selected = source.id === props.selectedId;
            return h(
              "button",
              {
                key: source.id,
                type: "button",
                role: "tab",
                "aria-selected": selected,
                tabIndex: props.measuring ? -1 : selected || index === 0 && !known ? 0 : -1,
                title: [...source.breadcrumb, source.label].join(" / "),
                onClick: () => props.choose(index),
                onKeydown: (event) => navigate(event, index)
              },
              source.label
            );
          })
        ]
      );
    };
  }
});

export {
  CanvasSourceSlider
};
