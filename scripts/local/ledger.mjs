import { resolve } from 'node:path';
import { platformLedger } from '../archive/migration-ledger.mjs';
import { migrationFiles } from '../archive/schema.mjs';
import { failureCode } from './child-failure.mjs';
// Which runner migrates this installation's database, read before any step
// writes to it. Prints one receipt: {ok, platform}, or {ok: false, refused}
// naming why Platform's ledger cannot vouch for this revision's migrations.
// Any other failure prints {ok: false, reason} with its machine code and exits 1; the private log keeps the rest.
async function readLedger() {
 const { getPlatformProxy } = await import('wrangler');
 const proxy = await getPlatformProxy({ configPath: resolve('wrangler.toml'), persist: { path: resolve('.wrangler/state/v3') }, remoteBindings: false });
 try { return { ok: true, platform: await platformLedger(proxy.env.DB, await migrationFiles()) }; }
 catch (error) { if (!/^migration_ledger:/.test(error.message)) throw error; return { ok: false, refused: error.message }; }
 finally { await proxy.dispose(); }
}
try { console.log(JSON.stringify(await readLedger())); }
catch (error) {
 console.error(error);
 console.log(JSON.stringify({ ok: false, reason: failureCode(error) }));
 process.exit(1); // A local runtime that failed to start keeps its handles open; nothing is left to wait for.
}
