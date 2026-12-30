// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Sample actual installed owner exports in the native selected top execution context.

use super::*;

/// Module import consumes the installed owner, without running setup or registering another extension.
/// `_setupDone` observes completion of the SugarCubes UI owner's async setup.
///
/// ComfyUI assigns `positionConversion` only after it has imported every extension module and
/// settled every extension's `setup`. From then on a SugarCubes whose public API or extension is
/// absent failed to load, whatever its version, and a SugarCubes that recorded a failed setup on
/// the document failed too; the sample reports either as a terminal SugarCubes failure instead of
/// waiting for a page that cannot become ready.
///
/// ComfyUI's own start can end without that. Its graph view raises the workspace spinner when it
/// mounts and lowers it when its start ends, however it ended: a lowered spinner without
/// `positionConversion` is a start that failed. Before that view mounts, the page needs its script
/// files, its list of users and, until its code runs, its style sheets. When the browser's last
/// request for one of them ended without an answer, the page stays as it is for good.
const SAMPLE: &str = r#"(async()=>{
const app=window.comfyAPI?.app?.app;
let missing=0;
const check=(condition,bit)=>{if(!condition)missing|=bit;return !!condition;};
const failed=(code,detail)=>JSON.stringify({schema_version:1,launch_id:LAUNCH,navigation_generation:NAV,
 outcome:{status:'failed',failure:{code,detail}}});
const unloaded=()=>failed('frontend_unavailable',"ComfyUI's page could not finish loading.");
const lostFile=()=>{
 const last=new Map(performance.getEntriesByType('resource').map(entry=>[entry.name,entry.responseStatus]));
 return [...last].some(([address,status])=>{const {origin,pathname}=new URL(address);
  return status===0&&origin===location.origin&&(pathname==='/api/users'||/^\/assets\/.*\.js$/.test(pathname)||!app&&/^\/assets\/.*\.css$/.test(pathname));});
};
const graphReady=check(app?.isGraphReady,1);
const vueReady=check(app?.vueAppReady===true,2);
if(vueReady?app.extensionManager?.spinner===false&&!app.positionConversion:document.readyState==='complete'&&lostFile())return unloaded();
let extensions;
// The public extension getter uses Pinia, installed before GraphCanvas mounts.
if(vueReady){extensions=app.extensions;check(Array.isArray(extensions),16);}
if(!graphReady||!vueReady)return JSON.stringify({incomplete:missing});
if(!check(app.positionConversion,4))return JSON.stringify({incomplete:missing});
if(!Array.isArray(extensions))return JSON.stringify({incomplete:missing});
// Every extension module loaded and every setup settled before positionConversion existed.
if(!window.SugarCubes||!extensions.some(extension=>extension.name==='SugarCubes.UI'))return failed('sugarcubes_unavailable','SugarCubes did not load in this page.');
if(document.documentElement?.getAttribute?.('data-sugarcubes-setup')==='failed')return failed('sugarcubes_failed','SugarCubes reported that its setup failed.');
const cubes=await import('/extensions/SugarCubes/comfyui/ui.js');
const canvas=app?.canvas?.canvas;
const bounds=canvas?.getBoundingClientRect();
const registered=check(Array.isArray(app?.extensions)&&app.extensions.includes(cubes.sugarCubesExtension),64);
const graph=check(!!app?.graph&&app.canvas?.graph===app.graph,128);
const connected=check(!!canvas?.isConnected&&!!bounds&&bounds.width>0&&bounds.height>0,256);
const complete=check(document.readyState==='complete',512);
const configured=check(!app?.configuringGraph,1024);
const splash=check(!document.getElementById('splash-loader'),2048);
const loading=complete&&configured&&splash;
const setup=check(cubes.sugarCubesUI?._setupDone===true,4096);
const readyApi=window.SugarCubes;
const api=check(readyApi,16384);
const library=check(!!readyApi&&typeof readyApi.openLibrary==='function',8192);
const ready=setup&&api&&library;
if(missing)return JSON.stringify({incomplete:missing});
if(typeof readyApi.configureDesktopFrame!=='function'||typeof readyApi.readDesktopFrame!=='function')throw new Error('SugarCubes desktop frame protocol 1 is unavailable.');
const frame=readyApi.readDesktopFrame();
if(!frame?.mounted)return JSON.stringify({configure_desktop_frame:1});
if(frame.schemaVersion!==1||frame.captionWidth!==138||frame.titlebarHeight!==34||frame.darkTheme!==NATIVE_DARK)throw new Error('SugarCubes desktop frame presentation differs from the native host.');
return JSON.stringify({schema_version:1,launch_id:LAUNCH,navigation_generation:NAV,
 outcome:{status:'ready',evidence:{frontend_version:FRONT,sugarcubes_version:CUBES,
 app_graph_ready:graph,canvas_connected:connected,loading_finished:loading,
 sugarcubes_registered:registered,sugarcubes_ready:ready}}});
})()"#;

pub(in crate::main_actor) fn probe_parameters(
    target: ProbeTarget,
    request: &MainWindowRequest,
) -> Result<String, DesktopError> {
    let frontend = serde_json::to_string(request.versions().frontend())
        .map_err(|cause| DesktopError::new("encode_main_versions", cause))?;
    let cubes = serde_json::to_string(request.versions().sugarcubes())
        .map_err(|cause| DesktopError::new("encode_main_versions", cause))?;
    let expression = SAMPLE
        .replace("LAUNCH", &target.identity.launch.get().to_string())
        .replace("NAV", &target.identity.navigation.get().to_string())
        .replace("FRONT", &frontend)
        .replace("CUBES", &cubes);
    let expression =
        expression.replace("NATIVE_DARK", if request.settings().dark { "true" } else { "false" });
    let expression = serde_json::to_string(&expression)
        .map_err(|cause| DesktopError::new("encode_main_probe", cause))?;
    let parameters = format!(
        "{{\"expression\":{expression},\"contextId\":{},\"awaitPromise\":true,\"returnByValue\":true}}",
        target.context
    );
    if parameters.len() > 8192 {
        return Err(DesktopError::message("encode_main_probe", "probe bound exceeded"));
    }
    Ok(parameters)
}
