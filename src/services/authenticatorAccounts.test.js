import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeAuthenticatorAccounts,
  filterAuthenticatorAccountsForSession,
} from './authenticatorAccounts.js';

test('dedupeAuthenticatorAccounts removes duplicate entries with the same backend id', () => {
  const list = [
    { id: 101, accountName: 'BNX Auth (alice@bnxmail.com)', createdAt: '2026-12-05T10:00:00Z' },
    { id: 101, accountName: 'BNX Auth (alice@bnxmail.com)', createdAt: '2026-12-05T10:00:00Z' },
    { id: '101', accountName: 'BNX Auth (alice@bnxmail.com)', createdAt: '2026-12-05T10:00:00Z' },
  ];

  const deduped = dedupeAuthenticatorAccounts(list);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 101);
});

test('dedupeAuthenticatorAccounts preserves genuinely separate backend registrations with the same account name/email', () => {
  const list = [
    { id: 101, accountName: 'BNX Auth (alice@bnxmail.com)', createdAt: '2026-12-05T10:00:00Z' },
    { id: 102, accountName: 'BNX Auth (alice@bnxmail.com)', createdAt: '2026-12-05T10:05:00Z' },
  ];

  const deduped = dedupeAuthenticatorAccounts(list);
  assert.equal(deduped.length, 2);
  assert.deepEqual(
    deduped.map((item) => item.id),
    [101, 102]
  );
});

test('filterAuthenticatorAccountsForSession scopes authenticators strictly to the active authenticated account', () => {
  const items = [{ id: 101, accountName: 'BNX Auth (alice@bnxmail.com)' }];

  assert.equal(
    filterAuthenticatorAccountsForSession({
      items,
      ownerToken: 'tok-alice',
      activeToken: 'tok-bob',
      ownerUserId: 10,
      activeUserId: 20,
    }).length,
    0
  );

  assert.equal(
    filterAuthenticatorAccountsForSession({
      items,
      ownerToken: 'tok-alice',
      activeToken: 'tok-alice',
      ownerUserId: 10,
      activeUserId: 10,
    }).length,
    1
  );

  assert.equal(
    filterAuthenticatorAccountsForSession({
      items,
      ownerToken: 'tok-alice',
      activeToken: '',
    }).length,
    0
  );
});
