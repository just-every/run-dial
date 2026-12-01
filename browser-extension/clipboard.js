export function offerLinks(url, starts, label, origin) {
  const base = new URL(url);
  if (base.origin !== origin) throw new Error("Dial returned a link outside this workspace.");
  return starts.map(start => {
    const href = new URL(base);
    href.searchParams.set("offeredStart", start);
    const anchor = document.createElement("a");
    anchor.href = href.href;
    anchor.textContent = label(start);
    return anchor;
  });
}

export function copyLinks(links) {
  const plain = links.map(link => link.textContent + " — " + link.href).join("\n");
  const html = links.map(link => link.outerHTML).join("<br>");
  return navigator.clipboard.write([new ClipboardItem({
    "text/plain": new Blob([plain], { type: "text/plain" }),
    "text/html": new Blob([html], { type: "text/html" }),
  })]);
}
