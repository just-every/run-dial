import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const branding = fileURLToPath(new URL("../src/branding.json", import.meta.url));
const firstRun = fileURLToPath(new URL("../src/first-run.json", import.meta.url));
export const publicBrandingId = "\0dial-public-branding";
const firstRunId = "\0dial-first-run";

/** Company answers belong to the Worker. Only the name from branding.json is public. */
export function companyFiles(): Plugin {
  return {
    name: "dial-company-files",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!importer || !(source.endsWith("/branding.json") || source.endsWith("/first-run.json"))) return;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (resolved?.id === branding) return publicBrandingId;
      if (resolved?.id === firstRun && this.environment.config.consumer === "server") return firstRunId;
    },
    load: {
      order: "post",
      async handler(id) {
        if (id === firstRunId && this.environment.config.consumer === "server") {
          this.addWatchFile(firstRun);
          const answers = JSON.parse(await readFile(firstRun, "utf8"));
          return `export default ${JSON.stringify(answers)};`;
        }
        if (id !== publicBrandingId) return;
        this.addWatchFile(branding);
        const { name } = JSON.parse(await readFile(branding, "utf8"));
        return `export default ${JSON.stringify({ name })};`;
      },
    },
  };
}
