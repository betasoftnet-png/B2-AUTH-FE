import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {
  buildDisableTwoFactorPayload,
  disableTwoFactorRequest,
} from './twoFactorDisable.js';

test('buildDisableTwoFactorPayload validates password and code verification modes strictly', () => {
  assert.equal(buildDisableTwoFactorPayload({ method: 'password', password: '   ' }).valid, false);
  assert.deepEqual(
    buildDisableTwoFactorPayload({ method: 'password', password: '  Secret@123  ' }),
    { valid: true, payload: { password: 'Secret@123' }, error: '' }
  );

  assert.equal(buildDisableTwoFactorPayload({ method: 'code', code: '' }).valid, false);
  assert.deepEqual(
    buildDisableTwoFactorPayload({ method: 'code', code: ' 123456 ' }),
    { valid: true, payload: { code: '123456' }, error: '' }
  );
  assert.deepEqual(
    buildDisableTwoFactorPayload({ method: 'code', code: 'ABCD-1234' }),
    { valid: true, payload: { code: 'ABCD-1234' }, error: '' }
  );
});

test('disableTwoFactorRequest sends verified payload with Authorization Bearer header and returns server response', async () => {
  let capturedRequest = null;
  const client = axios.create({
    adapter: async (config) => {
      capturedRequest = {
        url: config.url,
        method: config.method,
        auth: config.headers?.Authorization,
        body: JSON.parse(config.data),
      };
      return {
        status: 200,
        data: { success: true, message: '2FA disabled successfully' },
        headers: {},
        config,
      };
    },
  });

  const res = await disableTwoFactorRequest({
    axiosInstance: client,
    apiBase: 'https://api.bnxmail.com/api',
    accessToken: 'tok-valid',
    payload: { password: 'MyPassword1!' },
  });

  assert.equal(res.success, true);
  assert.equal(capturedRequest.url, 'https://api.bnxmail.com/api/users/2fa/disable');
  assert.equal(capturedRequest.method, 'post');
  assert.equal(capturedRequest.auth, 'Bearer tok-valid');
  assert.deepEqual(capturedRequest.body, { password: 'MyPassword1!' });
});

test('disableTwoFactorRequest surfaces backend errors without fake success', async () => {
  const client = axios.create({
    adapter: async (config) => {
      const err = new Error('Bad Request');
      err.config = config;
      err.response = {
        status: 400,
        data: { success: false, message: 'Invalid password or verification code' },
      };
      throw err;
    },
  });

  await assert.rejects(
    () =>
      disableTwoFactorRequest({
        axiosInstance: client,
        apiBase: 'https://api.bnxmail.com/api',
        accessToken: 'tok-valid',
        payload: { code: '000000' },
      }),
    (err) => err.response?.data?.message === 'Invalid password or verification code'
  );
});
