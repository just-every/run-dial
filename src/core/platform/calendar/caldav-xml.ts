import { SaxesParser } from "saxes";
import { ProviderFailure } from "./types";

export const dav = "DAV:";
export const caldav = "urn:ietf:params:xml:ns:caldav";

type Element = { name: string; attributes: Record<string, string>; children: Element[]; text: string };

export function invalidDav(): never {
  throw new ProviderFailure("invalid_provider_response", false);
}

export const child = (element: Element, namespace: string, name: string) =>
  element.children.find(entry => entry.name === namespace + name);

export function xmlText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export type DavEntry = { href: string; status?: number; properties: Element[] };

export function property(entry: DavEntry, namespace: string, name: string) {
  return entry.properties.find(element => element.name === namespace + name);
}

function status(element: Element) {
  const value = child(element, dav, "status")?.text.trim();
  if (value === undefined) return;
  const match = /^HTTP\/\d(?:\.\d)? ([1-5]\d{2})(?: |$)/u.exec(value);
  if (!match) invalidDav();
  return Number(match[1]);
}

export function readMultistatus(xml: string): DavEntry[] {
  const root: Element = { name: "", attributes: {}, children: [], text: "" };
  const stack = [root];
  const parser = new SaxesParser({ xmlns: true });
  parser.on("error", invalidDav);
  parser.on("doctype", invalidDav);
  parser.on("opentag", tag => {
    if (stack.length >= 32) invalidDav();
    const attributes = Object.fromEntries(Object.values(tag.attributes).map(attr => [attr.uri + attr.local, attr.value]));
    const element = { name: tag.uri + tag.local, attributes, children: [], text: "" };
    stack.at(-1)!.children.push(element);
    stack.push(element);
  });
  parser.on("closetag", () => { stack.pop(); });
  const append = (value: string) => { stack.at(-1)!.text += value; };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.write(xml).close();
  const multistatus = child(root, dav, "multistatus");
  if (!multistatus || child(multistatus, dav, "error")) invalidDav();
  return multistatus.children.filter(entry => entry.name === dav + "response").map(entry => {
    const href = child(entry, dav, "href")?.text.trim();
    if (!href || child(entry, dav, "error")) invalidDav();
    const props = entry.children.filter(element => element.name === dav + "propstat");
    for (const prop of props) {
      const code = status(prop);
      if (code !== 200 && code !== 404) invalidDav();
    }
    const code = status(entry);
    if (code === undefined && !props.length) invalidDav();
    return { href, status: code, properties: props.filter(prop => status(prop) === 200).flatMap(prop => child(prop, dav, "prop")?.children ?? []) };
  });
}

export function davBody(method: string, body: string) {
  return `<?xml version="1.0" encoding="utf-8"?><${method} xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${body}</${method}>`;
}
