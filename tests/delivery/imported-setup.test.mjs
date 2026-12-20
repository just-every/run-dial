import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { loadInstallerSeed } from '@runeditrun/rer/setup-manifest';
import { checkedPath } from '../../scripts/delivery/base/paths.mjs';
import { deploymentSpec } from '../../scripts/delivery/base/spec.mjs';
import { splitSqlStatements } from '../../scripts/delivery/base/sql-statements.mjs';
import { invalidConfigurationNames } from '../../scripts/operations-config.mjs';

const require = createRequire(import.meta.resolve('wrangler'));
const { Miniflare } = await import(pathToFileURL(require.resolve('miniflare')));
const config = JSON.parse(await readFile('scripts/delivery/base/packaging.json', 'utf8'));
const { model } = await loadInstallerSeed(process.cwd(), { setup: config.setup });
const answers = {
  OWNER_EMAIL: 'owner@example.test', MAIL_FROM: 'sender@example.test', MAIL_PROVIDER: 'rer',
  MAIL_RELAY_URL: 'https://relay.example.test/send', MAIL_API_KEY: 'synthetic-mail-only',
};
const stripe = {
  STRIPE_SECRET_KEY: 'sk_test_' + randomBytes(16).toString('hex'),
  STRIPE_CONNECT_CLIENT_ID: 'ca_' + randomBytes(16).toString('hex'),
  STRIPE_WEBHOOK_SECRET: 'whsec_' + randomBytes(16).toString('hex'),
};
const generated = { SESSION_SECRET: 'synthetic-session-'.repeat(3), SETUP_TOKEN: 'synthetic-setup-'.repeat(3) };
function checkPrivate(bytes) {
  for (const value of [...Object.values(stripe), ...Object.values(generated), answers.MAIL_API_KEY]) {
    assert.ok(!bytes.includes(value), 'setup value escaped its private binding');
  }
}

test('the installer rejects unknown inputs and the producer refuses a public Stripe client ID', async t => {
  assert.throws(() => model.validateInput({ ...answers, STRIPE_UNDECLARED: stripe.STRIPE_CONNECT_CLIENT_ID }),
    { message: 'Undeclared setup input STRIPE_UNDECLARED in rer-setup.json.' });

  // Keep the emitted config's relative migration paths valid without editing the build.
  const temp = await mkdtemp('dist/setup-check-');
  t.after(() => rm(temp, { recursive: true, force: true }));
  const wranglerFile = temp + '/wrangler.json';
  const wrangler = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'));
  wrangler.vars.STRIPE_CONNECT_CLIENT_ID = stripe.STRIPE_CONNECT_CLIENT_ID;
  await writeFile(wranglerFile, JSON.stringify(wrangler));
  await assert.rejects(deploymentSpec(process.cwd(), { ...config.artifact.specInputs, wranglerFile }),
    { message: 'Undeclared public build variable: STRIPE_CONNECT_CLIENT_ID' });
});

test('the packaged Worker serves setup state with or without optional Stripe secrets', async () => {
  const directory = await checkedPath(process.cwd(), 'delivery-artifact', 'directory');
  const bytes = await readFile(await checkedPath(directory, config.project.deployment.artifactFile));
  checkPrivate(bytes);
  const { deploymentSpec: spec, mainModule, modules, assets } = JSON.parse(bytes);
  assert.deepEqual(spec, JSON.parse(await readFile('management/integration/deployment-spec.json', 'utf8')));
  const manifest = { mainModule, modulesRoot: directory, modules: {} };
  for (const item of [...modules, ...assets]) {
    const payload = await readFile(await checkedPath(directory, item.payload));
    checkPrivate(payload);
    if (item.role === 'module') manifest.modules[item.name] = { type: item.type, contents: payload };
  }

  for (const payments of [{}, stripe]) {
    const input = model.validateInput({ ...answers, ...payments });
    checkPrivate(JSON.stringify(model.safeDraft(input)));
    const bindings = { ...spec.publicVariables, APP_URL: 'https://dial.example.test', ...generated, ...input };
    assert.deepEqual(invalidConfigurationNames(bindings), []);
    assert.deepEqual(invalidConfigurationNames({ ...bindings, ...stripe, STRIPE_CONNECT_CLIENT_ID: 'invalid' }),
      ['STRIPE_CONNECT_CLIENT_ID']);
    for (const name of spec.secretNames) assert.ok(bindings[name], name);
    for (const name of Object.keys(stripe)) {
      assert.ok(spec.optionalSecretNames.includes(name), name);
      assert.ok(bindings[name] === payments[name], name);
    }

    let outbound = 0;
    const outboundService = { type: 'fetcher', handler() { outbound++; throw Error('Unexpected outbound request'); } };
    const env = Object.fromEntries(Object.entries(bindings).map(([name, value]) => [name, { type: 'text', value }]));
    // Preserve the configured request origin across Miniflare's loopback listener.
    const worker = new Miniflare({ cf: false, upstream: bindings.APP_URL, workers: [{
      config: {
        type: 'worker', name: 'imported-setup', manifest,
        compatibilityDate: spec.compatibilityDate, compatibilityFlags: spec.compatibilityFlags,
        env: { ...env, DB: { type: 'd1', id: 'setup' } },
      },
      dev: { outboundService },
    }] });
    try {
      const db = await worker.getD1Database('DB');
      for (const migration of spec.migrations) {
        await db.batch(splitSqlStatements(migration.sql).map(sql => db.prepare(sql)));
      }
      const response = await worker.dispatchFetch(bindings.APP_URL + '/setup/state');
      const body = await response.text();
      checkPrivate(body);
      checkPrivate(JSON.stringify([...response.headers]));
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(body), { state: 'unclaimed' });
      assert.equal(outbound, 0);
    } finally { await worker.dispose(); }
  }
});
