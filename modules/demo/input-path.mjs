import { existsSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const example = '.rer/setup-answers.json';
const insideRoot = (root, path) => { const rel = relative(root, path); return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel) ? rel : undefined; };

// The CLI and standalone Vite copy share checkout-path resolution. The CLI
// supplies its public diagnostics; other callers retain filesystem errors.
// An absolute path that resolves inside the checkout is the same input as its
// relative form; one outside the checkout is refused with where it must go.
export async function containedInput(root, path, { optional = false, privateFile = false, refuse = message => new Error(message), missing = (_message, error) => error } = {}) {
 const checkout = await realpath(root);
 const outside = () => {
  const resolved = resolve(checkout, String(path)), shown = isAbsolute(String(path)) ? '' : ` (resolves to ${resolved})`;
  return Object.assign(refuse(`Input path ${JSON.stringify(path)}${shown} is outside the seed checkout ${checkout}. Input files must sit inside the checkout and be given relative to it, with no .. and no absolute path outside it, for example ${example}. Move the file into the checkout, then pass that path.`), { outsideCheckout: true });
 };
 if (typeof path !== 'string' || !path) throw outside();
 if (isAbsolute(path)) {
  const inside = insideRoot(checkout, resolve(path)) ?? insideRoot(resolve(root), resolve(path));
  if (!inside) throw outside();
  path = inside;
 }
 if (path.split(/[\\/]/).some(part => part === '..' || part === '')) throw outside();
 const destination = resolve(checkout, path), parts = relative(checkout, destination).split(sep);
 let current = checkout;
 for (let i = 0; i < parts.length; i++) {
  current = resolve(current, parts[i]);
  let status; try { status = await lstat(current); } catch (error) {
   if (error.code === 'ENOENT' && optional) return destination;
   if (error.code === 'ENOENT') {
    const elsewhere = resolve(path);
    const found = elsewhere !== destination && existsSync(elsewhere) ? ` A file exists at ${elsewhere}, outside the checkout: move it to ${destination}.` : '';
    throw missing(`Missing input file: ${path}. rer looked for ${destination}, relative to the seed checkout ${checkout}; input files must sit inside it, for example ${example}.${found}`, error);
   }
   throw error;
  }
  if (status.isSymbolicLink()) throw refuse(`Symlink refused at ${path}; preserve it and resolve placement first.`);
  if (i < parts.length - 1 && !status.isDirectory()) throw refuse(`Unsafe path ancestor for ${path}.`);
  if (privateFile && i === parts.length - 1 && (!status.isFile() || status.nlink !== 1 || (status.mode & 0o077) !== 0 || (process.getuid && status.uid !== process.getuid()))) {
   const onlyMode = status.isFile() && status.nlink === 1 && !(process.getuid && status.uid !== process.getuid());
   throw refuse(`Input must be an owned regular private file (0600): ${path}.${onlyMode ? ` It has mode ${(status.mode & 0o777).toString(8).padStart(4, '0')}; run: chmod 600 ${JSON.stringify(destination)}` : ''}`);
  }
 }
 return destination;
}
