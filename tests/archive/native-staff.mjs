import assert from 'node:assert/strict';
import { captures, operators, request, token } from './auth.mjs';

export async function readmitArchiveAdmin(platform, admin) {
  const { binding, db } = platform;
  const service = await operators(binding);
  await service.requestMagicLink(request('/api/auth/magic-links', {}), admin.email);
  assert.equal((await captures(binding)).length, 0, 'held staff cannot receive an ordinary sign-in link');

  await service.requestMagicLink(request('/api/auth/magic-links', {}), 'owner@example.test');
  const ownerMail = (await captures(binding))[0].message;
  const ownerSignIn = await service.handle(request('/auth/confirm', { token: token(ownerMail) }));
  assert.equal(ownerSignIn.status, 303);
  const owner = request('/api/app/api-administrators', {}, ownerSignIn.headers.get('set-cookie').split(';')[0]);
  assert.equal((await service.auth.getSession(owner)).operator.role, 'owner');
  await assert.rejects(service.auth.setOperatorStatus(owner, admin.id, 'active'), error => error.code === 'invitation_required');

  await service.auth.invite(owner, { email: admin.email, displayName: admin.display_name, role: 'admin', returnTo: '/app' });
  assert.deepEqual({ ...db.prepare('SELECT role,status FROM oa_operators WHERE id=?').get(admin.id) }, { role: 'admin', status: 'invited' });
  await assert.rejects(service.auth.setOperatorStatus(owner, admin.id, 'active'), error => error.code === 'invitation_required');
  const invitation = (await captures(binding)).find(row => row.message.to.includes(admin.email)).message;
  const adminSignIn = await service.handle(request('/auth/confirm', { token: token(invitation) }));
  assert.equal(adminSignIn.status, 303);
  const actor = request('/api/app/operators', {}, adminSignIn.headers.get('set-cookie').split(';')[0]);
  const session = await service.auth.getSession(actor);
  assert.equal(session.operator.id, admin.id);
  assert.equal(session.operator.role, 'admin');
  assert.ok((await service.auth.listSessions(actor, admin.id)).some(row => row.id === session.id && row.active));
  await assert.rejects(service.auth.listOperators(actor), error => error.status === 403);
  assert.equal(db.prepare('SELECT 1 FROM oa_invitation_cancellations WHERE operator_id=?').get(admin.id), undefined);
  assert.deepEqual({ ...db.prepare('SELECT * FROM oa_invitation_cancellations').get() }, { operator_id: 'zz-cancelled', operator_version: 2 });
}
