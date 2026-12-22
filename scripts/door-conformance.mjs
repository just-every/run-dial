import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

// The pinned CLI ships the conformance journey of the door it was released with.
// Check this repository's door with the unedited copy recorded beside it in
// base-copies.json. Call before importing the CLI. Remove once the pin has it.
export function useRecordedDoorConformance(root) {
  const packaged = "/@runeditrun/rer/modules/agent-door/conformance/";
  const recorded = pathToFileURL(`${root}/modules/agent-door/conformance/`).href;
  let shipped;
  registerHooks({ resolve(specifier, context, next) {
    // The copy still reaches the CLI's own files through the package.
    if (shipped && specifier.startsWith("../../../") && context.parentURL?.startsWith(recorded)) {
      context = { ...context, parentURL: shipped + context.parentURL.slice(recorded.length) };
    }
    const resolved = next(specifier, context), start = resolved.url.indexOf(packaged);
    if (start < 0) return resolved;
    shipped = resolved.url.slice(0, start + packaged.length);
    const url = recorded + resolved.url.slice(shipped.length);
    return existsSync(new URL(url)) ? { ...resolved, url } : resolved;
  } });
}
