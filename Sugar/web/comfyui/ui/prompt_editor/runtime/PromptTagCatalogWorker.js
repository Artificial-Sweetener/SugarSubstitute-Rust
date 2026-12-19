import {
  packBundledPromptTags,
  readPromptTagCatalogRequest
} from "./chunk-5F6OTJQU.js";
import "./chunk-ZS4GT7HO.js";
import "./chunk-L7Y4VI3F.js";

// frontend/comfyui/ui/core/DedicatedWorkerRealm.ts
function workerPort(scope) {
  return "addEventListener" in scope && typeof scope.addEventListener === "function" && "postMessage" in scope && typeof scope.postMessage === "function";
}
function installInDedicatedWorker(install, scope = globalThis) {
  if ("document" in scope || !("importScripts" in scope) || !workerPort(scope)) return false;
  install(scope);
  return true;
}

// frontend/comfyui/ui/prompt_editor/runtime/PromptTagCatalogWorker.ts
function installPromptTagCatalogWorker(scope) {
  scope.addEventListener("message", (event) => {
    scope.postMessage(packBundledPromptTags(readPromptTagCatalogRequest(event.data)));
  });
}
installInDedicatedWorker(installPromptTagCatalogWorker);
export {
  installPromptTagCatalogWorker
};
