import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAuthenticatorEmail,
  dedupeAuthenticatorAccounts,
  mergeAuthenticatorAccountsForDisplay,
  filterAuthenticatorAccountsForSession,
} from './authenticatorAccounts.js';

test('extractAuthenticatorEmail normalizes emails from accountName, email, or account fields', () => {
  assert.equal(
    extractAuthenticatorEmail({ accountName: 'BNX Auth (  Alice@BNXMail.com )' }),
    'alice@bnxmail.com'
  );
  assert.equal(
    extractAuthenticatorEmail({ email: '  BOB@Example.org ' }),
    'bob@example.org'
  );
  assert.equal(
    extractAuthenticatorEmail({ accountName: 'Personal Vault' }),
    ''
  );
});

test('mergeAuthenticatorAccountsForDisplay merges duplicate email rows even with distinct backend ids while preserving registrations', () => {
  const apiRows = [
    { id: 101, accountName: 'BNX Auth (alice@bnxmail.com)', createdAt: '2026-12-05T10:00:00Z' },
    { id: 102, accountName: '  BNX Auth (ALICE@bnxmail.com)  ', createdAt: '2026-12-05T10:01:00Z' },
    { id: 103, accountName: 'alice@bnxmail.com', createdAt: '2026-12-05T10:02:00Z' },
    { id: 104, accountName: 'BNX Auth (bob@gmail.com)', createdAt: '2026-12-05T10:03:00Z' },
  ];

  const merged = mergeAuthenticatorAccountsForDisplay(apiRows);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].normalizedEmail, 'alice@bnxmail.com');
  assert.equal(merged[0].registrations.length, 3);
  assert.deepEqual(
    merged[0].registrations.map((r) => r.id),
    [101, 102, 103]
  );
  assert.equal(merged[1].normalizedEmail, 'bob@gmail.com');
  assert.equal(merged[1].registrations.length, 1);
});

test('dedupeAuthenticatorAccounts removes identical ids while preserving distinct ids for backend state', () => {
  const list = [
    { id: 101, accountName: 'BNX Auth (alice@bnxmail.com)' },
    { id: 101, accountName: 'BNX Auth (alice@bnxmail.com)' },
    { id: 102, accountName: 'BNX Auth (alice@bnxmail.com)' },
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
