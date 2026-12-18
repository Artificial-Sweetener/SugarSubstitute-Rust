import {
  useModelImage
} from "./chunk-WRELBXWZ.js";
import {
  ModelImageElement
} from "./chunk-B7ST4H4O.js";
import {
  ModelBlankCard
} from "./chunk-ZA2JOTCW.js";
import {
  defineComponent,
  h
} from "./chunk-X4RPKKVO.js";

// frontend/comfyui/ui/model_library/vue/ModelCatalogImage.ts
var ModelCatalogImage = defineComponent({
  name: "SugarCubeModelCatalogImage",
  inheritAttrs: false,
  props: {
    image: { type: Object, required: true },
    fallback: { type: Boolean, default: false }
  },
  setup(props, { attrs }) {
    const image = useModelImage(
      () => props.image.url,
      () => props.image
    );
    return () => {
      const { url, unavailable } = image();
      if (url) return h(ModelImageElement, { ...attrs, url });
      return unavailable && props.fallback ? h(ModelBlankCard, { state: "none" }) : null;
    };
  }
});

export {
  ModelCatalogImage
};
