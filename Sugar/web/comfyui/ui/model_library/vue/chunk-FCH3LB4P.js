import {
  ModelTransferFill
} from "./chunk-ST7BNC5U.js";
import {
  useModelImage
} from "./chunk-WRELBXWZ.js";
import {
  ModelImageElement
} from "./chunk-B7ST4H4O.js";
import {
  defineComponent,
  h
} from "./chunk-X4RPKKVO.js";

// frontend/comfyui/ui/model_library/vue/ModelTransferView.ts
var ModelTransferView = defineComponent({
  props: { transfer: { type: Object, required: true } },
  setup(props) {
    const image = useModelImage(() => props.transfer.model.previewUrl);
    return () => {
      const { url } = image();
      const pictured = { "sc-model-transfer-pictured": !!url };
      return h("div", { class: ["sc-model-transfer-presentation", pictured] }, [
        url ? h(ModelImageElement, { class: "sc-model-transfer-thumbnail", url }) : null,
        h(ModelTransferFill, { progress: props.transfer }),
        h("span", { class: "sc-model-transfer-caption", "aria-hidden": "true" }, [
          h("span", null, "Downloading"),
          h("span", null, props.transfer.model.name)
        ])
      ]);
    };
  }
});

export {
  ModelTransferView
};
