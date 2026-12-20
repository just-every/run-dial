import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { serveHosted } from "@runeditrun/rer/internal/cli/hosted-output.mjs";
import { hash } from "../../modules/deploy-kit/validation.mjs";
import { contract } from "../contract.mjs";

// Inspect the actual definitions independently of the documentation renderer.
// No person, policy, token or invocation is needed to construct the registry.
async function registeredTools(hosted, surface) {
  const compiled = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { createServices } from "./src/core/app/services.ts";
      export { dialTools } from "./src/agent-door/tools.ts";
      export { registryMetadata } from "./src/agent-door/registry-metadata.ts";
      export { eventsTool } from "./modules/agent-door/events.ts";
      export { registry } from "./modules/agent-door/registry.ts";
    ` },
    bundle: true, write: false, platform: "node", format: "esm",
  });
  const api = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].contents).toString("base64"));
  const db = await hosted.database("DB");
  const services = api.createServices(db, { APP_URL: hosted.origin, MAIL_PROVIDER: "none" }, hosted);
  const options = { db, origin: hosted.origin, seed: surface.seed, capabilities: surface.capabilities, tools: api.dialTools(services) };
  // Exercise the same registry with a native tool restricted to embedded
  // invocation and events disabled. Neither may enter the public projection.
  const [embedded, visible] = options.tools;
  const restricted = api.registryMetadata({
    ...options, capabilities: options.capabilities.filter(capability => capability !== "events"),
    tools: [{ ...embedded, exposure: "invoke" }, visible],
  }, []);
  assert.deepEqual(restricted.tools.map(tool => tool.name), [visible.name]);

  const tools = api.registry(options);
  if (options.capabilities.includes("events")) tools.push(api.eventsTool({ options, tools, now: Date.now }));
  return tools.filter(tool => tool.exposure !== "invoke").sort((a, b) => a.name.localeCompare(b.name));
}

contract(["BASE-AGENT-013", "BASE-AGENT-010"], "the unclaimed Worker declares public tool scopes and effects before authorization", async () => {
  const surface = JSON.parse(await readFile("agent-surface.json", "utf8"));
  const seed = JSON.parse(await readFile("seed.json", "utf8"));
  let outbound = 0;
  const hosted = await serveHosted(process.cwd(), { outboundService: () => { outbound++; assert.fail("Unexpected outbound request"); } });
  try {
    const request = async (accept, method = "GET") => {
      const response = await hosted.fetch("docs/agents", { method, headers: accept ? { accept } : {} });
      assert.equal(response.status, method === "POST" ? 405 : 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(response.headers.get("vary"), /\bAccept\b/i);
      assert.equal(response.headers.get("set-cookie"), null);
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      return response;
    };
    const html = await (await request()).text();
    const json = await (await request("application/json")).text();
    for (const [accept, type, body] of [
      [undefined, "text/html", html],
      ["*/*", "text/html", html],
      ["text/html, application/json", "text/html", html],
      ["application/json;q=0, */*", "text/html", html],
      ["text/html, application/json;q=0.5", "text/html", html],
      ["application/json", "application/json", json],
      ["application/json, */*", "application/json", json],
      ["text/html;q=0.2, Application/JSON", "application/json", json],
    ]) {
      for (const method of ["GET", "HEAD"]) {
        const response = await request(accept, method);
        assert.equal(response.headers.get("content-type").split(";")[0], type);
        assert.equal(await response.text(), method === "HEAD" ? "" : body);
      }
    }
    const refused = await request("application/json", "POST");
    assert.equal(refused.headers.get("allow"), "GET, HEAD");
    assert.equal(await refused.text(), "");

    const { release, declarationSha256, ...declaration } = JSON.parse(json);
    const resource = await (await hosted.fetch(".well-known/oauth-protected-resource/mcp")).json();
    assert.equal(resource.resource, hosted.origin + "/mcp");
    const tools = surface.tools.filter(tool => tool.exposure !== "invoke")
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, scope, readOnly, classes }) => ({
        name, scope, annotations: { readOnlyHint: readOnly }, classes,
        requirements: {
          idempotencyKey: !readOnly,
          ...(name === "dial.events.list" ? { eventVisibility: {
            nativeRecordScopes: ["dial:read"], nativeOwner: true,
            clients: { history: true, sensitive: "autonomous", dailyCap: false },
            polls: { currentHost: true, sensitive: "autonomous", measure: "participantCount", applicableDailyCap: false },
          } } : {}),
        },
      }));
    assert.deepEqual(declaration, { schema: "dial-agent-tools/1", seed: surface.seed, resource: resource.resource, tools });
    const registered = await registeredTools(hosted, surface);
    assert.deepEqual(declaration.tools.map(({ name, scope, annotations, classes, requirements }) =>
      [name, scope, annotations.readOnlyHint, classes, requirements.idempotencyKey, requirements.nativeProofKind]),
    registered.map(tool => [tool.name, tool.scope, tool.readOnly, tool.classes,
      tool.inputSchema.required?.includes("idempotency_key") ?? false, tool.proofKind]));
    assert.deepEqual([...new Set(tools.map(tool => tool.scope))].sort(), resource.scopes_supported);
    assert.deepEqual([...html.matchAll(/data-agent-tool="([^"]+)"/g)].map(match => match[1]), tools.map(tool => tool.name));
    for (const [name, scope, read] of [
      ["dial.events.list", "events:read", true],
      ["dial.bookings.outcomes", "dial:outcomes", true],
      ["dial.bookings.attendance", "dial:attendance", false],
    ]) {
      const tool = declaration.tools.find(tool => tool.name === name);
      assert.equal(tool.scope, scope);
      assert.equal(tool.annotations.readOnlyHint, read);
    }

    assert.equal(declarationSha256, hash(declaration));
    assert.deepEqual(release, { seedVersion: seed.version, status: "reported", deployment: hosted.identity, artifactProof: "unavailable" });
    await hosted.rebind(["RER_DEPLOY_FINGERPRINT"]);
    const unbound = await (await request("application/json")).json();
    assert.deepEqual(unbound, {
      ...declaration, declarationSha256,
      release: { seedVersion: seed.version, status: "unavailable", deployment: null, artifactProof: "unavailable" },
    });
    assert.equal(outbound, 0);
  } finally {
    await hosted.close();
  }
});
