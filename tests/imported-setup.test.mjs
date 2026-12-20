import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadSetupManifest } from '../scripts/delivery/base/setup-manifest.mjs';

test('imported setup secrets keep their required or optional status in the published deployment spec', async () => {
  const config = JSON.parse(await readFile('scripts/delivery/base/packaging.json', 'utf8'));
  const policy = config.artifact.specInputs;
  const { manifest } = await loadSetupManifest(process.cwd(), config.setup, policy.mail);
  const published = JSON.parse(await readFile('management/integration/deployment-spec.json', 'utf8'));
  assert.deepEqual(published.secretNames, policy.secretNames);
  assert.deepEqual(published.optionalSecretNames, policy.optionalSecretNames);

  // Managed import adds secrets omitted from the form, including optional ones.
  const setupNames = [...manifest.fields.map(field => field.name), ...published.secretNames, ...published.optionalSecretNames];
  assert.deepEqual(setupNames.filter(name => name.startsWith('RER_')), []);
  assert.ok(!policy.publicVariableNames.includes('RER_AGENT_INSTALLER_KEYS'));
  assert.ok(!Object.hasOwn(published.publicVariables, 'RER_AGENT_INSTALLER_KEYS'));

  const secrets = manifest.fields.filter(field => field.kind === 'secret');
  assert.ok(secrets.some(field => field.name === 'STRIPE_CONNECT_CLIENT_ID' && field.input === 'entered' && field.required === false));
  for (const { name, required } of secrets) {
    assert.equal(published.secretNames.includes(name), required, name);
    assert.equal(published.optionalSecretNames.includes(name), !required, name);
    assert.ok(!policy.publicVariableNames.includes(name), name);
    assert.ok(!Object.hasOwn(published.publicVariables, name), name);
  }
});
