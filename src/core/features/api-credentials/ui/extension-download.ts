import { strToU8, zipSync } from "fflate";

const files = import.meta.glob<string>("/browser-extension/*", { query: "?raw", import: "default", eager: true });

export function downloadExtension() {
  const entries = Object.fromEntries(Object.entries(files).map(([path, source]) => [path.split("/").pop()!, strToU8(source)]));
  const archive = zipSync(entries);
  const url = URL.createObjectURL(new Blob([new Uint8Array(archive)], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url; link.download = "dial-browser-extension.zip"; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
