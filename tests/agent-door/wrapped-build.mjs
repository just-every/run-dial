import { randomUUID } from "node:crypto";
import { cp, readFile, rm, writeFile } from "node:fs/promises";

/** The same build behind an entry of the test's own. It runs from a copy beside the build: other fixtures load every
 * module they find in dist/server. `files` is given the build's own entry, and names the new one "entry.mjs". */
async function wrappedBuild(files) {
  const directory = "dist/server-wrapped-" + randomUUID();
  await cp("dist/server", directory, { recursive: true });
  const config = JSON.parse(await readFile(directory + "/wrangler.json", "utf8"));
  const written = { ...files(`./${config.main}`), "wrangler.json": JSON.stringify({ ...config, main: "entry.mjs" }) };
  for (const [file, text] of Object.entries(written)) await writeFile(`${directory}/${file}`, text);
  return { wrangler: directory + "/wrangler.json", remove: () => rm(directory, { recursive: true }) };
}

/** A clock that a test can move forward. D1 keeps wall time, which only trails. */
export const movableBuild = () => wrappedBuild(app => ({
  "clock.mjs": `const Wall = Date;
let offset = 0;
const now = () => Wall.now() + offset;
globalThis.Date = new Proxy(Wall, {
  construct: (target, args, subclass) => Reflect.construct(target, args.length ? args : [now()], subclass),
  get: (target, key, receiver) => key === "now" ? now : Reflect.get(target, key, receiver),
});
export const move = value => { offset = value; };`,
  "entry.mjs": `import { move } from "./clock.mjs";
import app from "${app}";
export * from "${app}";
export default { ...app, async fetch(request, env, context) {
  if (new URL(request.url).pathname !== "/__clock") return app.fetch(request, env, context);
  move((await request.json()).offset);
  return new Response(null, { status: 204 });
} };`,
}));

/** How many D1 queries the request before took. Cloudflare ends one at 1,000; the local rig does not. */
export const countingBuild = () => wrappedBuild(app => ({
  "entry.mjs": `import app from "${app}";
export * from "${app}";
let queries = 0;
const plain = Symbol("statement");
const counted = statement => new Proxy(statement, { get(target, key) {
  if (key === plain) return target;
  if (key === "bind") return (...values) => counted(target.bind(...values));
  const own = target[key];
  return typeof own === "function" ? (...args) => { queries++; return own.apply(target, args); } : own;
} });
const counting = db => new Proxy(db, { get(target, key) {
  if (key === "prepare") return sql => counted(target.prepare(sql));
  if (key === "batch") return statements => { queries += statements.length; return target.batch(statements.map(item => item[plain])); };
  const own = target[key];
  return typeof own === "function" ? own.bind(target) : own;
} });
export default { ...app, async fetch(request, env, context) {
  if (new URL(request.url).pathname === "/__queries") return Response.json(queries);
  queries = 0;
  return app.fetch(request, { ...env, DB: counting(env.DB) }, context);
} };`,
}));

/** One statement that a test can have land between the door's decision on the next call and that call's own write,
 * which is where another caller's change lands when two of them meet. */
export const meetingBuild = () => wrappedBuild(app => ({
  "entry.mjs": `import app from "${app}";
export * from "${app}";
let waiting;
const meeting = db => {
  let decided = false;
  return new Proxy(db, { get(target, key) {
    const own = target[key];
    if (key === "prepare") return sql => { decided ||= sql.includes("INSERT INTO agent_door_usage"); return target.prepare(sql); };
    if (key !== "batch") return typeof own === "function" ? own.bind(target) : own;
    return async statements => {
      const results = await target.batch(statements);
      if (decided && waiting) { const { sql, values } = waiting; waiting = undefined; await target.prepare(sql).bind(...values).run(); }
      return results;
    };
  } });
};
export default { ...app, async fetch(request, env, context) {
  if (new URL(request.url).pathname !== "/__meanwhile") return app.fetch(request, { ...env, DB: meeting(env.DB) }, context);
  waiting = await request.json();
  return new Response(null, { status: 204 });
} };`,
}));
