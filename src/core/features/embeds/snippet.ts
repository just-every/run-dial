export type EmbedMode = "inline" | "modal" | "floating" | "text";

/** Keep the bootstrap attributes and published trigger markup in one place. */
export function embedSnippet(publicOrigin: string, handle: string, slug: string, mode: EmbedMode) {
  const script = `<script async src="${new URL("/embed/dial.js", publicOrigin).href}" data-dial-handle="${handle}" data-dial-embed="${slug}" data-dial-mode="${mode}"></script>`;
  if (mode === "modal") return `<button type="button" data-dial-embed="${slug}">Book a time</button>\n${script}`;
  if (mode === "text") return `<a href="${new URL(`/book/${handle}/${slug}`, publicOrigin).href}" data-dial-text="${handle}/${slug}">Book a time</a>\n${script}`;
  return script;
}
