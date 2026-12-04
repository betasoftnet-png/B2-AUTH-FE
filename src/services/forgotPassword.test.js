import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { STORAGE_KEYS, clearExpiredAccountInStorage, createAuthSessionManager, upsertAccountInStorage } from './authSession.js';
import {
  RECOVERY_METHODS,
  fetchForgotPasswordOptions,
  formatRecoveryError,
  normalizeRecoveryIdentifier,
  normalizeRecoveryMethod,
  resetForgotPassword,
  sendForgotPasswordOtp,
  verifyForgotPasswordOtp,
} from './forgotPassword.js';

const createMemoryStorage = (initial = {}) => {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
};

test('normalizes recovery identifiers and methods safely', () => {
  assert.equal(normalizeRecoveryIdentifier('  alice  '), 'alice@bnxmail.com');
  assert.equal(normalizeRecoveryIdentifier(' alice+tag@gmail.com '), 'alice+tag@gmail.com');
  assert.equal(normalizeRecoveryIdentifier('   '), '');
  assert.equal(normalizeRecoveryMethod(' phone '), 'PHONE');
  assert.equal(normalizeRecoveryMethod('email'), 'EMAIL');
  assert.equal(normalizeRecoveryMethod('sms'), '');
});

test('completes unauthenticated PHONE and EMAIL OTP recovery without stale auth headers or retries', async () => {
  const localStorage = createMemoryStorage({
    [STORAGE_KEYS.ACCESS_TOKEN]: 'stale.jwt.token',
  });
  const sessionStorage = createMemoryStorage();
  let sessionExpiredCalled = false;
  const requests = [];

  const client = axios.create({
    adapter: async (config) => {
      requests.push({
        method: config.method?.toUpperCase(),
        url: config.url,
        params: config.params,
        data: config.data ? JSON.parse(config.data) : undefined,
        auth: config.headers?.Authorization,
      });

      if (config.url.endsWith('/auth/forgot-password/options')) {
        return {
          status: 200,
          data: {
            success: true,
            data: { recoveryEmail: 'a***e@gmail.com', phoneNumber: '*******321' },
          },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/auth/forgot-password/send-otp')) {
        return {
          status: 200,
          data: { success: true, message: 'OTP sent successfully', data: null },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/auth/forgot-password/verify-otp')) {
        return {
          status: 200,
          data: { success: true, message: 'OTP verified successfully', data: null },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/auth/reset-password')) {
        return {
          status: 200,
          data: { success: true, message: 'Password reset successfully', data: null },
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected URL: ${config.url}`);
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'https://api.bnxmail.com/api',
    localStorageObj: localStorage,
    sessionStorageObj: sessionStorage,
    onSessionExpired: () => {
      sessionExpiredCalled = true;
    },
  });
  const eject = manager.installInterceptors();

  try {
    const opts = await fetchForgotPasswordOptions({
      axiosInstance: client,
      apiBase: 'https://api.bnxmail.com/api',
      identifier: ' alice+1@bnxmail.com ',
    });
    assert.equal(opts.identifier, 'alice+1@bnxmail.com');
    assert.equal(opts.options.phoneNumber, '*******321');

    await sendForgotPasswordOtp({
      axiosInstance: client,
      apiBase: 'https://api.bnxmail.com/api',
      identifier: 'alice+1@bnxmail.com',
      method: RECOVERY_METHODS.PHONE,
    });

    await sendForgotPasswordOtp({
      axiosInstance: client,
      apiBase: 'https://api.bnxmail.com/api',
      identifier: 'alice+1@bnxmail.com',
      method: RECOVERY_METHODS.EMAIL,
    });

    await verifyForgotPasswordOtp({
      axiosInstance: client,
      apiBase: 'https://api.bnxmail.com/api',
      identifier: 'alice+1@bnxmail.com',
      otp: '123456',
    });

    await resetForgotPassword({
      axiosInstance: client,
      apiBase: 'https://api.bnxmail.com/api',
      identifier: 'alice+1@bnxmail.com',
      otp: '123456',
      newPassword: 'NewPassword@123',
    });

    assert.equal(sessionExpiredCalled, false);
    assert.equal(requests.length, 5);
    assert.deepEqual(requests[1].data, { identifier: 'alice+1@bnxmail.com', method: 'PHONE' });
    assert.deepEqual(requests[2].data, { identifier: 'alice+1@bnxmail.com', method: 'EMAIL' });
    assert.deepEqual(requests[3].data, { identifier: 'alice+1@bnxmail.com', otp: '123456' });
    assert.deepEqual(requests[4].data, {
      identifier: 'alice+1@bnxmail.com',
      otp: '123456',
      newPassword: 'NewPassword@123',
    });
    for (const req of requests) {
      assert.equal(req.auth, undefined);
    }
  } finally {
    eject();
  }
});

test('does not retry failed 400 OTP requests and formats non-enumerating errors', async () => {
  let sendAttempts = 0;
  const client = axios.create({
    adapter: async (config) => {
      sendAttempts += 1;
      const err = new Error('Bad Request');
      err.config = config;
      err.response = {
        status: 400,
        data: { success: false, message: 'User not found: victim@bnxmail.com' },
      };
      throw err;
    },
  });

  await assert.rejects(
    () =>
      sendForgotPasswordOtp({
        axiosInstance: client,
        apiBase: 'https://api.bnxmail.com/api',
        identifier: 'victim@bnxmail.com',
        method: 'PHONE',
      }),
    (err) => {
      const msg = formatRecoveryError(err, 'send-otp');
      assert.equal(msg.includes('victim@bnxmail.com'), false);
      assert.equal(msg.includes('User not found'), false);
      return true;
    }
  );
  assert.equal(sendAttempts, 1);

  // Rejects empty identifier client-side before making network call
  await assert.rejects(
    () =>
      sendForgotPasswordOtp({
        axiosInstance: client,
        apiBase: 'https://api.bnxmail.com/api',
        identifier: '   ',
        method: 'EMAIL',
      }),
    (err) => err.isValidationError === true
  );
  assert.equal(sendAttempts, 1);

  assert.equal(
    formatRecoveryError(
      { response: { status: 400, data: { message: 'Please wait 42 seconds before requesting a new code.' } } },
      'send-otp'
    ),
    'Please wait 42 seconds before requesting a new code.'
  );
  assert.equal(
    formatRecoveryError({ response: { status: 400, data: { message: 'OTP has expired' } } }, 'verify-otp'),
    'Verification code has expired. Please request a new code.'
  );
  assert.equal(
    formatRecoveryError({ response: { status: 400, data: { message: 'Invalid OTP' } } }, 'verify-otp'),
    'Invalid or expired verification code. Please try again.'
  );
  assert.equal(
    formatRecoveryError(
      { response: { status: 400, data: { message: 'The provided flow ID or template ID is invalid.' } } },
      'send-otp'
    ),
    'The provided flow ID or template ID is invalid.'
  );
  const smtpConfigMsg = formatRecoveryError(
    {
      response: {
        status: 400,
        data: {
          message: 'SMTP configuration is missing. Please configure an external SMTP host (SPRING_MAIL_HOST) and credentials.',
        },
      },
    },
    'send-otp'
  );
  assert.equal(smtpConfigMsg.includes('SPRING_MAIL_HOST'), false);
  assert.equal(smtpConfigMsg.includes('SMTP'), false);
  const smsConfigMsg = formatRecoveryError(
    {
      response: {
        status: 400,
        data: { message: 'SMS template ID is missing. Please set SMS_PROVIDER_TEMPLATEID.' },
      },
    },
    'send-otp'
  );
  assert.equal(smsConfigMsg.includes('SMS_PROVIDER_'), false);
});

test('password reset clears revoked tokens for the target account', () => {
  const localStorage = createMemoryStorage();
  const alice = { userId: 10, email: 'alice@bnxmail.com', username: 'alice' };
  const bob = { userId: 20, email: 'bob@bnxmail.com', username: 'bob' };
  upsertAccountInStorage(localStorage, { token: 'bob-tok', refreshToken: 'bob-ref', userData: bob, setAsActive: false });
  upsertAccountInStorage(localStorage, { token: 'alice-tok', refreshToken: 'alice-ref', userData: alice, setAsActive: true });

  const remaining = clearExpiredAccountInStorage(localStorage, { email: 'alice@bnxmail.com' }, { removeAccountEntry: true });
  assert.equal(localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN), null);
  assert.equal(localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN), null);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].userData.email, 'bob@bnxmail.com');
});
