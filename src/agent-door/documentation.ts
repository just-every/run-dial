import { parseAccept } from "hono/utils/accept";
import manifest from "../../seed.json";
import type { deploymentHealth } from "../base/deployment-health";
import { stableJson } from "../core/shared/stable-json";
import { escapeHtml as escape } from "../core/features/delivery/branded-layout";
import { pageStyle } from "../../modules/agent-door/page-style.ts";
import type { RegistryMetadata } from "./registry-metadata";

type Deployment = ReturnType<typeof deploymentHealth>["deployment"];

// HTML remains the default. Require an explicit JSON range, respecting a more
// specific HTML preference (including q=0) over a wildcard.
function prefersJson(request: Request) {
  const ranges = parseAccept(request.headers.get("accept")?.toLowerCase() ?? "");
  const quality = (type: string) => ranges.find(range => range.type === type)?.q;
  const json = quality("application/json") ?? 0;
  const html = quality("text/html");
  return json > 0 && (html === undefined ? json >= (quality("text/*") ?? quality("*/*") ?? 0) : json > html);
}

// The deploy kit compares these fields with a separately held receipt.
// Neither the seed version nor a hash of this response verifies the Worker.
function servingRelease({ sourceSha, fingerprint, versionId }: Deployment) {
  const reported = typeof sourceSha === "string" && /^[a-f0-9]{40}$/.test(sourceSha)
    && typeof fingerprint === "string" && /^[a-f0-9]{64}$/.test(fingerprint)
    && typeof versionId === "string" && versionId !== "00000000-0000-0000-0000-000000000000"
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(versionId);
  return {
    seedVersion: manifest.version, status: reported ? "reported" : "unavailable",
    deployment: reported ? { sourceSha, fingerprint, versionId } : null,
    artifactProof: "unavailable",
  };
}

async function declarationResponse(metadata: RegistryMetadata, deployment: Deployment, headers: HeadersInit) {
  const declaration = {
    schema: "dial-agent-tools/1", seed: metadata.seed, resource: metadata.resource,
    tools: metadata.tools.map(({ name, scope, annotations, classes, requirements }) =>
      ({ name, scope, annotations, classes, requirements })),
  };
  const bytes = new TextEncoder().encode(stableJson(declaration));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const declarationSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");

  return Response.json({ ...declaration, declarationSha256, release: servingRelease(deployment) }, { headers });
}

/** Public registration metadata only; no session, policy or native record reads. */
export function agentDocumentation(request: Request, metadata: RegistryMetadata, deployment: Deployment) {
  const json = prefersJson(request);
  const headers = {
    "content-type": json ? "application/json; charset=utf-8" : "text/html; charset=utf-8",
    "cache-control": "no-store", vary: "Accept",
    "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  };
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  if (request.method === "HEAD") return new Response(null, { headers });
  if (json) return declarationResponse(metadata, deployment, headers);
  const tools = metadata.tools.map(tool => `<li data-agent-tool="${escape(tool.name)}"><h3><code>${escape(tool.name)}</code></h3><p><strong>${escape(tool.title)}</strong> — ${escape(tool.description)}</p><dl><dt>Possible classes</dt><dd>${escape(tool.classes.join(", "))}</dd><dt>Scope</dt><dd><code>${escape(tool.scope)}</code></dd></dl></li>`).join("");
  const resources = metadata.resourceTemplates.map(resource => `<li data-agent-resource="${escape(resource.uriTemplate)}"><h3>${escape(resource.name)}</h3><p><code>${escape(resource.uriTemplate)}</code></p><p>${escape(resource.description)}</p></li>`).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Agent reference · ${escape(metadata.name)}</title><style>${pageStyle}</style></head><body><a class="skip" href="#main">Skip to content</a><header><a href="/docs">${escape(metadata.name)} documentation</a><nav aria-label="On this page"><a href="#tools">Tools</a><a href="#resources">Resource templates</a></nav></header><main id="main"><h1>Agent reference</h1><p>Specialist: <strong>${escape(metadata.specialist)}</strong>.</p><p>This inventory describes the current declared Core registry. Using a tool requires the sponsoring person's authority and an answered company policy.</p><section id="tools"><h2>Tools</h2><ul class="stack">${tools}</ul></section><section id="resources"><h2>Resource templates</h2>${resources ? `<ul class="stack">${resources}</ul>` : "<p>No resource templates are mounted.</p>"}</section></main></body></html>`;
  return new Response(html, { headers });
}
