import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RECOVERY_EMAIL_ERROR,
  RECOVERY_PHONE_ERROR,
  validateRecoveryEmail,
  validateRecoveryMobile,
  parseStoredRecoveryPhone,
  validateRecoveryForm,
} from './recoveryValidation.js';

test('validateRecoveryEmail accepts trimmed valid emails and rejects malformed or same-account emails', () => {
  const ok = validateRecoveryEmail('  backup.user+1@external.org  ', ['primary@bnxmail.com']);
  assert.equal(ok.valid, true);
  assert.equal(ok.trimmed, 'backup.user+1@external.org');
  assert.equal(ok.error, '');

  const invalidEmails = [
    'incomplete',
    'user@',
    '@example.com',
    'user@localhost',
    'user@domain',
    'user@domain..com',
    'user@.domain.com',
    'user@domain.com.',
    'user@domain.c',
    'user@domain.123',
    'a@b@c.com',
    'user name@example.com',
    'user@exa mple.com',
    '.user@example.com',
    'user.@example.com',
    '   ',
    'primary@bnxmail.com',
    '  PRIMARY@BNXMAIL.COM ',
  ];

  for (const candidate of invalidEmails) {
    const res = validateRecoveryEmail(candidate, ['primary@bnxmail.com']);
    assert.equal(res.valid, false, `Expected invalid email: "${candidate}"`);
    assert.equal(res.error, RECOVERY_EMAIL_ERROR);
  }
});

test('validateRecoveryMobile validates Indian (+91) numbers strictly', () => {
  for (const valid of ['9876543210', '6123456789', '7012345678', '8987654321', ' 98765 43210 ', '98765-43210']) {
    const res = validateRecoveryMobile(valid, 'IN');
    assert.equal(res.valid, true, `Expected valid IN mobile: "${valid}"`);
    assert.equal(res.error, '');
    assert.equal(res.digits.length, 10);
  }

  const invalidPhones = [
    '0000000000',
    '1111111111',
    '1234567890',
    '9999999999',
    '5876543210',
    '0987654321',
    '987654321',
    '98765432101',
    '98765abc10',
    '98765@4321',
    '+919876543210',
    '-987654321',
    '98765--432',
    '   ',
  ];

  for (const candidate of invalidPhones) {
    const res = validateRecoveryMobile(candidate, 'IN');
    assert.equal(res.valid, false, `Expected invalid IN mobile: "${candidate}"`);
    assert.equal(res.error, RECOVERY_PHONE_ERROR);
  }
});

test('validateRecoveryMobile enforces rules per selected country code', () => {
  assert.equal(validateRecoveryMobile('4155552671', 'US').valid, true);
  assert.equal(validateRecoveryMobile('1155552671', 'US').valid, false);
  assert.equal(validateRecoveryMobile('7700900123', 'GB').valid, true);
  assert.equal(validateRecoveryMobile('5700900123', 'GB').valid, false);
  assert.equal(validateRecoveryMobile('501234567', 'AE').valid, true);
  assert.equal(validateRecoveryMobile('5012345678', 'AE').valid, false);
  assert.equal(validateRecoveryMobile('81234567', 'SG').valid, true);
  assert.equal(validateRecoveryMobile('9876543210', 'SG').valid, false);
});

test('parseStoredRecoveryPhone and validateRecoveryForm preserve defaults and block invalid save states', () => {
  assert.deepEqual(parseStoredRecoveryPhone('9876543210'), { countryCode: 'IN', nationalNumber: '9876543210' });
  assert.deepEqual(parseStoredRecoveryPhone('+919876543210'), { countryCode: 'IN', nationalNumber: '9876543210' });
  assert.deepEqual(parseStoredRecoveryPhone('+14155552671'), { countryCode: 'US', nationalNumber: '4155552671' });

  // Both empty -> disabled
  assert.equal(validateRecoveryForm({ recoveryEmail: '', phoneNumber: '', countryCode: 'IN' }).valid, false);

  // One valid, one empty -> allowed
  const emailOnly = validateRecoveryForm({
    recoveryEmail: '  recovery@example.com  ',
    phoneNumber: '',
    countryCode: 'IN',
    currentAccountEmails: ['me@bnxmail.com'],
  });
  assert.equal(emailOnly.valid, true);
  assert.equal(emailOnly.sanitized.recoveryEmail, 'recovery@example.com');

  // One valid, one invalid -> blocked
  const mixedInvalid = validateRecoveryForm({
    recoveryEmail: 'recovery@example.com',
    phoneNumber: '1234567890',
    countryCode: 'IN',
    currentAccountEmails: ['me@bnxmail.com'],
  });
  assert.equal(mixedInvalid.valid, false);
  assert.equal(mixedInvalid.errors.recoveryEmail, '');
  assert.equal(mixedInvalid.errors.phoneNumber, RECOVERY_PHONE_ERROR);
});
