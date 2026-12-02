import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const brandingFile = root => join(root, 'src/branding.json');
export const readBranding = async root => JSON.parse(await readFile(brandingFile(root), 'utf8'));

export async function prepareBranding(root, answer) {
 if (!answer) return;
 const path = brandingFile(root);
 const text = await readFile(path, 'utf8'), branding = JSON.parse(text);
 const name = answer.trim();
 if (!name || branding.name === name) return;
 const indent = text.match(/^\{\r?\n([ \t]+)"/)?.[1];
 await writeFile(path, JSON.stringify({ ...branding, name }, null, indent) + (text.endsWith('\n') ? '\n' : ''));
}
