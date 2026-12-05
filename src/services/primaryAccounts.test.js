import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveProfileAvatarUrl,
  resolvePrimaryStatusFromApi,
  syncPrimaryStatusInAccounts,
  resolvePrimaryAccountsForUser,
} from './primaryAccounts.js';

test('resolvePrimaryAccountsForUser uses consistent /emails/list and /users/me data even when localStorage isPrimary was stale false', () => {
  const accounts = [
    {
      token: 'tok-alice',
      userData: { userId: 10, email: 'alice@bnxmail.com', firstName: 'Alice', lastName: 'Smith', accountType: 'PERSONAL', isPrimary: false },
    },
    {
      token: 'tok-other-user',
      userData: { userId: 99, email: 'bob@bnxmail.com', firstName: 'Bob', lastName: 'Other', accountType: 'BUSINESS', isPrimary: true },
    },
  ];
  const userEmails = [
    { id: 1, emailName: 'alice', email: 'alice@bnxmail.com', isPrimary: true, active: true },
    { id: 2, emailName: 'alice.alt', email: 'alice.alt@bnxmail.com', isPrimary: false, active: true },
  ];
  const profileData = {
    userId: 10,
    email: 'alice@bnxmail.com',
    firstName: 'Alice',
    lastName: 'Smith',
    profilePictureUrl: '/api/users/profile-picture/alice',
    isPrimary: true,
    active: true,
  };

  const result = resolvePrimaryAccountsForUser({
    userEmails,
    profileData,
    accounts,
    accessToken: 'tok-alice',
    apiBase: 'https://api.bnxmail.com/api',
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].email, 'alice@bnxmail.com');
  assert.equal(result[0].name, 'Alice Smith');
  assert.equal(result[0].avatarUrl, 'https://api.bnxmail.com/api/users/profile-picture/alice');
  assert.equal(result[0].avatarInitial, 'A');
  assert.equal(result[0].active, true);
  assert.equal(result[0].isPrimary, true);
  assert.equal(result[0].isCurrent, true);
});

test('does not assume logged-in Personal/Business/Child account is primary when API reports isPrimary false', () => {
  const result = resolvePrimaryAccountsForUser({
    userEmails: [{ id: 1, emailName: 'user', email: 'user@bnxmail.com', isPrimary: false, active: true }],
    profileData: { userId: 5, email: 'user@bnxmail.com', accountType: 'PERSONAL', isPrimary: false, mailboxes: [{ emailId: 1, email: 'user@bnxmail.com', isPrimary: false }] },
    accounts: [{ token: 'tok-1', userData: { userId: 5, email: 'user@bnxmail.com', accountType: 'BUSINESS', isPrimary: false } }],
    accessToken: 'tok-1',
  });

  assert.equal(result.length, 0);
});

test('deduplicates primary accounts present in both userEmails and profileData.mailboxes', () => {
  const result = resolvePrimaryAccountsForUser({
    userEmails: [{ id: 1, emailName: 'corp', email: 'corp@bnxmail.com', isPrimary: true, active: true }],
    profileData: {
      userId: 7,
      email: 'corp@bnxmail.com',
      firstName: 'Corp',
      lastName: 'Admin',
      isPrimary: true,
      mailboxes: [{ emailId: 1, email: 'CORP@bnxmail.com', isPrimary: true }],
    },
    accounts: [{ token: 'tok-7', userData: { userId: 7, email: 'corp@bnxmail.com', isPrimary: true } }],
    accessToken: 'tok-7',
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].email, 'corp@bnxmail.com');
});

test('syncPrimaryStatusInAccounts updates only matching authenticated user and resolvePrimaryStatusFromApi inspects mailboxes', () => {
  assert.equal(
    resolvePrimaryStatusFromApi({ isPrimary: false, mailboxes: [{ email: 'a@bnxmail.com', isPrimary: true }] }, []),
    true
  );
  assert.equal(resolvePrimaryStatusFromApi({ isPrimary: false, mailboxes: [] }, []), false);

  const initialAccounts = [
    { token: 't1', userData: { userId: 10, email: 'a@bnxmail.com', isPrimary: false } },
    { token: 't2', userData: { userId: 20, email: 'b@bnxmail.com', isPrimary: false } },
  ];

  const { accounts: synced, changed } = syncPrimaryStatusInAccounts(initialAccounts, {
    userId: 10,
    email: 'a@bnxmail.com',
    isPrimary: true,
  });

  assert.equal(changed, true);
  assert.equal(synced[0].userData.isPrimary, true);
  assert.equal(synced[1].userData.isPrimary, false);
  assert.equal(resolveProfileAvatarUrl('https://cdn.example.com/a.png', 'https://api.bnxmail.com/api'), 'https://cdn.example.com/a.png');
});
