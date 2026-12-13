import {
  SpellcheckSession
} from "./chunk-XII7LH4B.js";

// frontend/comfyui/ui/prompt_editor/runtime/PromptSpellcheckSessions.ts
var sessions = /* @__PURE__ */ new WeakMap();
function spellcheckSessionFor(gateway) {
  if (!gateway) return null;
  let session = sessions.get(gateway);
  if (!session) {
    session = new SpellcheckSession(gateway);
    sessions.set(gateway, session);
  }
  return session;
}

export {
  spellcheckSessionFor
};
