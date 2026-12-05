import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isExternalSessionRevoked,
  filterActiveExternalSessions,
  removeRevokedExternalSessionFromList,
} from './externalSessions.js';

test('filterActiveExternalSessions excludes revoked sessions and preserves active authorized apps', () => {
  const apiSessions = [
    { id: 11, appName: 'Bit Tool', clientId: 'bit-tool', revoked: true, status: 'Revoked' },
    { id: 21, appName: 'Beta Website', clientId: 'beta_website', revoked: false, status: 'Authorized' },
    { id: 22, appName: 'Beta Website', clientId: 'beta_website', revoked: false, status: 'Authorized' },
  ];

  const active = filterActiveExternalSessions(apiSessions);
  assert.equal(active.length, 1);
  assert.equal(active[0].clientId, 'beta_website');
  assert.equal(isExternalSessionRevoked(apiSessions[0]), true);
  assert.equal(isExternalSessionRevoked(apiSessions[1]), false);
});

test('removeRevokedExternalSessionFromList removes revoked app and sibling clientId sessions while keeping other apps', () => {
  const current = [
    { id: 11, appName: 'Bit Tool', clientId: 'bit-tool', revoked: false, status: 'Authorized' },
    { id: 12, appName: 'Bit Tool', clientId: 'bit-tool', revoked: false, status: 'Authorized' },
    { id: 21, appName: 'Beta Website', clientId: 'beta_website', revoked: false, status: 'Authorized' },
  ];

  const remaining = removeRevokedExternalSessionFromList(current, 11);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].clientId, 'beta_website');
});
