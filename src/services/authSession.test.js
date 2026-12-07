import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {
  SESSION_EXPIRED_MESSAGE,
  STORAGE_KEYS,
  buildAuthorizeRedirectUrl,
  buildOAuthSearchString,
  createAuthSessionManager,
  doesTokenMatchAccount,
  formatSessionExpiredMessage,
  hasValidOrRefreshableSession,
  isCancelledError,
  isTokenExpiredOrExpiringSoon,
  isTransientNetworkOrServerError,
  parseOAuthParams,
  pruneExpiredSessionsInStorage,
  upsertAccountInStorage,
} from './authSession.js';

const createMemoryStorage = (initial = {}) => {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
};

const makeJwt = ({ sub, userId, expOffsetSec }) => {
  const header = globalThis.Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = globalThis.Buffer.from(
    JSON.stringify({
      sub,
      userId,
      exp: Math.floor(Date.now() / 1000) + expOffsetSec,
    })
  ).toString('base64url');
  return `${header}.${payload}.sig`;
};

test('preserves client_id, redirect_uri, state, and PKCE params across OAuth flow', () => {
  const sessionStorage = createMemoryStorage();
  const search =
    '?client_id=cliks-business&redirect_uri=https%3A%2F%2Fcliksbusiness.com%2Fauth&state=xyz123&mode=business&code_challenge=abc_challenge&code_challenge_method=S256&prompt=login';

  const parsed = parseOAuthParams(search, '/', sessionStorage);
  assert.equal(parsed.clientId, 'cliks-business');
  assert.equal(parsed.redirectUri, 'https://cliksbusiness.com/auth');
  assert.equal(parsed.state, 'xyz123');
  assert.equal(parsed.registrationMode, 'business');
  assert.equal(parsed.codeChallenge, 'abc_challenge');
  assert.equal(parsed.codeChallengeMethod, 'S256');
  assert.equal(parsed.prompt, 'login');

  // Visiting legal page restores saved OAuth params from sessionStorage
  const legalParsed = parseOAuthParams('', '/privacy-policy', sessionStorage);
  assert.equal(legalParsed.clientId, 'cliks-business');
  assert.equal(legalParsed.codeChallenge, 'abc_challenge');
  assert.equal(legalParsed.codeChallengeMethod, 'S256');

  const rebuilt = buildOAuthSearchString(legalParsed);
  const rebuiltParams = new URLSearchParams(rebuilt);
  assert.equal(rebuiltParams.get('client_id'), 'cliks-business');
  assert.equal(rebuiltParams.get('redirect_uri'), 'https://cliksbusiness.com/auth');
  assert.equal(rebuiltParams.get('state'), 'xyz123');
  assert.equal(rebuiltParams.get('code_challenge'), 'abc_challenge');
  assert.equal(rebuiltParams.get('code_challenge_method'), 'S256');

  assert.equal(
    buildAuthorizeRedirectUrl('https://cliksbusiness.com/auth?src=portal', 'auth-code-1', 'xyz123'),
    'https://cliksbusiness.com/auth?src=portal&code=auth-code-1&state=xyz123'
  );
});

test('never triggers session-expired logout on public login 401 and never calls authorize without auth', async () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  let expiredCalled = false;
  const calls = [];

  const client = axios.create({
    adapter: async (config) => {
      calls.push({ url: config.url, auth: config.headers?.Authorization });
      if (config.url.endsWith('/auth/login')) {
        const err = new Error('Unauthorized');
        err.config = config;
        err.response = { status: 401, data: { success: false, message: 'Invalid credentials' } };
        throw err;
      }
      throw new Error(`Unexpected call: ${config.url}`);
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
    sessionStorageObj: sessionStorage,
    onSessionExpired: () => {
      expiredCalled = true;
    },
  });
  const eject = manager.installInterceptors();

  try {
    await assert.rejects(
      () => client.post('http://localhost:8080/api/auth/login', { email: 'a@bnxmail.com', password: 'wrong' }),
      (err) => err.response?.status === 401
    );
    assert.equal(expiredCalled, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].auth, undefined);

    await assert.rejects(
      () =>
        manager.authorizeOAuth({
          clientId: 'cliks-business',
          redirectUri: 'https://cliksbusiness.com/auth',
          state: 's1',
          account: null,
        }),
      (err) => err.isSessionExpired === true
    );
    // /oauth/authorize was NEVER called without authentication
    assert.equal(calls.length, 1);
  } finally {
    eject();
  }
});

test('proactively refreshes expired access token before /api/oauth/authorize', async () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const expiredAccess = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: -120 });
  const freshAccess = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 3600 });
  const validRefresh = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 86400 });

  const alice = { userId: 10, email: 'alice@bnxmail.com', username: 'alice', accountType: 'BUSINESS' };
  upsertAccountInStorage(localStorage, {
    token: expiredAccess,
    refreshToken: validRefresh,
    userData: alice,
  });

  const calls = [];
  const client = axios.create({
    adapter: async (config) => {
      calls.push({ url: config.url, auth: config.headers?.Authorization });
      if (config.url.endsWith('/auth/refresh')) {
        return {
          status: 200,
          data: {
            success: true,
            data: { ...alice, accessToken: freshAccess, refreshToken: validRefresh },
          },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/oauth/authorize')) {
        assert.equal(config.headers.Authorization, `Bearer ${freshAccess}`);
        return {
          status: 200,
          data: { success: true, data: { code: 'code-123', state: 'st-1' } },
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected URL: ${config.url}`);
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
    sessionStorageObj: sessionStorage,
  });
  const eject = manager.installInterceptors();

  try {
    const result = await manager.authorizeOAuth({
      clientId: 'cliks-business',
      redirectUri: 'https://cliksbusiness.com/auth',
      state: 'st-1',
      account: { token: expiredAccess, refreshToken: validRefresh, userData: alice },
    });
    assert.equal(result.code, 'code-123');
    assert.equal(result.redirectUrl, 'https://cliksbusiness.com/auth?code=code-123&state=st-1');
    assert.deepEqual(
      calls.map((c) => c.url),
      ['http://localhost:8080/api/auth/refresh', 'http://localhost:8080/api/oauth/authorize']
    );
    assert.equal(localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN), freshAccess);
  } finally {
    eject();
  }
});

test('shares one refresh for concurrent 401s and retries /api/oauth/authorize only once', async () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const staleValidLookingAccess = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 600 });
  const freshAccess = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 3600 });
  const validRefresh = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 86400 });

  const alice = { userId: 10, email: 'alice@bnxmail.com', username: 'alice', accountType: 'BUSINESS' };
  upsertAccountInStorage(localStorage, {
    token: staleValidLookingAccess,
    refreshToken: validRefresh,
    userData: alice,
  });

  let refreshCount = 0;
  let authorizeCalls = 0;
  let failAllAuthorize = false;

  const client = axios.create({
    adapter: async (config) => {
      if (config.url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 10));
        return {
          status: 200,
          data: { success: true, data: { ...alice, accessToken: freshAccess, refreshToken: validRefresh } },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/emails/list') || config.url.endsWith('/users/me')) {
        if (config.headers.Authorization === `Bearer ${staleValidLookingAccess}`) {
          const err = new Error('401');
          err.config = config;
          err.response = { status: 401, data: { message: 'Token expired' } };
          throw err;
        }
        return { status: 200, data: { success: true, data: {} }, headers: {}, config };
      }
      if (config.url.endsWith('/oauth/authorize')) {
        authorizeCalls += 1;
        if (failAllAuthorize || config.headers.Authorization === `Bearer ${staleValidLookingAccess}`) {
          const err = new Error('401');
          err.config = config;
          err.response = { status: 401, data: { message: 'Unauthorized' } };
          throw err;
        }
        return {
          status: 200,
          data: { success: true, data: { code: 'retried-code', state: 's2' } },
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected URL: ${config.url}`);
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
    sessionStorageObj: sessionStorage,
  });
  const eject = manager.installInterceptors();

  try {
    // Concurrent 401s share a single /auth/refresh
    await Promise.all([
      client.get('http://localhost:8080/api/emails/list', {
        headers: { Authorization: `Bearer ${staleValidLookingAccess}` },
      }),
      client.get('http://localhost:8080/api/users/me', {
        headers: { Authorization: `Bearer ${staleValidLookingAccess}` },
      }),
    ]);
    assert.equal(refreshCount, 1);

    // Force an always-401 authorize to verify max 1 retry (no infinite loop)
    failAllAuthorize = true;
    await assert.rejects(
      () =>
        manager.authorizeOAuth({
          clientId: 'cliks-business',
          redirectUri: 'https://cliksbusiness.com/auth',
          state: 's2',
          account: { token: freshAccess, refreshToken: validRefresh, userData: alice },
        }),
      (err) => err.response?.status === 401
    );
    // 1 initial attempt + 1 retry after refresh = 2 total
    assert.equal(authorizeCalls, 2);
    assert.equal(refreshCount, 2);
  } finally {
    eject();
  }
});

test('does not log out or clear tokens on temporary network/server failure during refresh', async () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const expiredAccess = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: -60 });
  const freshAccess = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 3600 });
  const validRefresh = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 86400 });

  const alice = { userId: 10, email: 'alice@bnxmail.com', username: 'alice', accountType: 'BUSINESS' };
  upsertAccountInStorage(localStorage, {
    token: expiredAccess,
    refreshToken: validRefresh,
    userData: alice,
  });

  let expiredCallbackFired = false;
  let networkDown = true;

  const client = axios.create({
    adapter: async (config) => {
      if (config.url.endsWith('/auth/refresh')) {
        if (networkDown) {
          const err = new Error('Network Error');
          err.config = config;
          err.code = 'ERR_NETWORK';
          throw err;
        }
        return {
          status: 200,
          data: { success: true, data: { ...alice, accessToken: freshAccess, refreshToken: validRefresh } },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/oauth/authorize')) {
        return {
          status: 200,
          data: { success: true, data: { code: 'recovered-code', state: 's3' } },
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected URL: ${config.url}`);
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
    sessionStorageObj: sessionStorage,
    onSessionExpired: () => {
      expiredCallbackFired = true;
    },
  });
  const eject = manager.installInterceptors();

  try {
    await assert.rejects(
      () =>
        manager.authorizeOAuth({
          clientId: 'cliks-business',
          redirectUri: 'https://cliksbusiness.com/auth',
          state: 's3',
          account: { token: expiredAccess, refreshToken: validRefresh, userData: alice },
        }),
      (err) => isTransientNetworkOrServerError(err)
    );
    assert.equal(expiredCallbackFired, false);
    assert.equal(localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN), validRefresh);

    // Network recovers -> retry succeeds
    networkDown = false;
    const recovered = await manager.authorizeOAuth({
      clientId: 'cliks-business',
      redirectUri: 'https://cliksbusiness.com/auth',
      state: 's3',
      account: { token: expiredAccess, refreshToken: validRefresh, userData: alice },
    });
    assert.equal(recovered.code, 'recovered-code');
  } finally {
    eject();
  }
});

test('handles expired/revoked refresh token cleanly and isolates multi-account tokens', async () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const aliceToken = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 3600 });
  const bobToken = makeJwt({ sub: 'bob@bnxmail.com', userId: 20, expOffsetSec: -30 });
  const bobRevokedRefresh = makeJwt({ sub: 'bob@bnxmail.com', userId: 20, expOffsetSec: 86400 });

  const alice = { userId: 10, email: 'alice@bnxmail.com', username: 'alice' };
  const bob = { userId: 20, email: 'bob@bnxmail.com', username: 'bob' };

  upsertAccountInStorage(localStorage, { token: aliceToken, refreshToken: aliceToken, userData: alice });
  upsertAccountInStorage(localStorage, { token: bobToken, refreshToken: bobRevokedRefresh, userData: bob });

  assert.equal(doesTokenMatchAccount(aliceToken, bob), false);
  assert.equal(doesTokenMatchAccount(aliceToken, alice), true);
  assert.equal(isTokenExpiredOrExpiringSoon(bobToken), true);

  const client = axios.create({
    adapter: async (config) => {
      if (config.url.endsWith('/auth/refresh')) {
        const err = new Error('Refresh token revoked');
        err.config = config;
        err.response = { status: 401, data: { success: false, message: 'Refresh token was expired or revoked.' } };
        throw err;
      }
      throw new Error(`Unexpected URL: ${config.url}`);
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
    sessionStorageObj: sessionStorage,
  });
  const eject = manager.installInterceptors();

  try {
    // Rejects cross-account token reuse
    await assert.rejects(
      () =>
        manager.authorizeOAuth({
          clientId: 'cliks-business',
          redirectUri: 'https://cliksbusiness.com/auth',
          state: 's4',
          account: { token: aliceToken, refreshToken: '', userData: bob },
        }),
      (err) => err.isSessionExpired === true
    );

    // Revoked refresh token removes Bob's expired entry while preserving Alice's account
    await assert.rejects(
      () =>
        manager.authorizeOAuth({
          clientId: 'cliks-business',
          redirectUri: 'https://cliksbusiness.com/auth',
          state: 's4',
          account: { token: bobToken, refreshToken: bobRevokedRefresh, userData: bob },
        }),
      (err) => err.isSessionExpired === true
    );

    const remaining = JSON.parse(localStorage.getItem(STORAGE_KEYS.ACCOUNTS));
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].userData.email, 'alice@bnxmail.com');
  } finally {
    eject();
  }
});

test('cancels previous account pending requests on account switch', async () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const aliceToken = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 3600 });
  const alice = { userId: 10, email: 'alice@bnxmail.com', username: 'alice' };
  upsertAccountInStorage(localStorage, { token: aliceToken, refreshToken: aliceToken, userData: alice });

  const client = axios.create({
    adapter: async (config) => {
      await new Promise((r) => setTimeout(r, 30));
      if (config.signal?.aborted) {
        throw new axios.CanceledError('Aborted');
      }
      return { status: 200, data: { success: true, data: { code: 'late-alice-code' } }, headers: {}, config };
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
    sessionStorageObj: sessionStorage,
  });
  const eject = manager.installInterceptors();

  try {
    const pendingAlice = manager.authorizeOAuth({
      clientId: 'cliks-business',
      redirectUri: 'https://cliksbusiness.com/auth',
      state: 's5',
      account: { token: aliceToken, refreshToken: aliceToken, userData: alice },
    });

    // User immediately switches account
    manager.cancelPendingRequests('Switched to another account');

    await assert.rejects(() => pendingAlice, (err) => isCancelledError(err));
  } finally {
    eject();
  }
});

test('prevents duplicate concurrent /api/oauth/authorize requests and reuses cross-tab refreshed tokens', async () => {
  const sharedLocalStorage = createMemoryStorage();
  const tab1SessionStorage = createMemoryStorage();
  const tab2SessionStorage = createMemoryStorage();

  const oldToken = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 300 });
  const tab1FreshToken = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 3600 });
  const refreshToken = makeJwt({ sub: 'alice@bnxmail.com', userId: 10, expOffsetSec: 86400 });
  const alice = { userId: 10, email: 'alice@bnxmail.com', username: 'alice' };

  upsertAccountInStorage(sharedLocalStorage, {
    token: oldToken,
    refreshToken,
    userData: alice,
  });

  let authorizeCount = 0;
  let refreshCount = 0;

  const client = axios.create({
    adapter: async (config) => {
      if (config.url.endsWith('/oauth/authorize')) {
        authorizeCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return {
          status: 200,
          data: { success: true, data: { code: 'single-code', state: 'st' } },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/emails/list')) {
        if (config.headers.Authorization === `Bearer ${oldToken}`) {
          const err = new Error('401');
          err.config = config;
          err.response = { status: 401, data: { message: 'Token expired' } };
          throw err;
        }
        return {
          status: 200,
          data: { success: true, data: { emails: [] } },
          headers: {},
          config,
        };
      }
      if (config.url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        return {
          status: 200,
          data: { success: true, data: { ...alice, accessToken: tab1FreshToken, refreshToken } },
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected URL: ${config.url}`);
    },
  });

  const tab2Manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: sharedLocalStorage,
    sessionStorageObj: tab2SessionStorage,
  });
  const eject = tab2Manager.installInterceptors();

  try {
    // Rapid double click triggers only 1 /oauth/authorize request
    const [res1, res2] = await Promise.all([
      tab2Manager.authorizeOAuth({
        clientId: 'cliks-business',
        redirectUri: 'https://cliksbusiness.com/auth',
        state: 'st',
        account: { token: oldToken, refreshToken, userData: alice },
      }),
      tab2Manager.authorizeOAuth({
        clientId: 'cliks-business',
        redirectUri: 'https://cliksbusiness.com/auth',
        state: 'st',
        account: { token: oldToken, refreshToken, userData: alice },
      }),
    ]);
    assert.equal(authorizeCount, 1);
    assert.equal(res1.code, 'single-code');
    assert.equal(res2.code, 'single-code');

    // Simulate Tab 1 already refreshed token into shared localStorage
    upsertAccountInStorage(sharedLocalStorage, {
      token: tab1FreshToken,
      refreshToken,
      userData: alice,
    });
    // Tab 2's sessionStorage remains isolated from Tab 1
    parseOAuthParams('?client_id=cliks-business&redirect_uri=https://cliksbusiness.com/auth', '/', tab1SessionStorage);
    assert.equal(tab2SessionStorage.getItem(STORAGE_KEYS.OAUTH_PARAMS), null);

    // Tab 2 sends a request with oldToken -> gets 401 -> sees Tab 1 already stored tab1FreshToken -> retries without extra /auth/refresh
    const emailsRes = await client.get('http://localhost:8080/api/emails/list', {
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    assert.equal(emailsRes.data.success, true);
    assert.equal(refreshCount, 0);
  } finally {
    eject();
  }
});

test('verifyWithBackend catches backend-invalidated token, refreshes once, and never forwards stale token', async () => {
  const localStorage = createMemoryStorage();
  const alice = { userId: 77, email: 'alice@bnxmail.com', username: 'alice' };
  const invalidatedJwt = makeJwt({ sub: 'alice@bnxmail.com', userId: 77, expOffsetSec: 600 });
  const freshJwt = makeJwt({ sub: 'alice@bnxmail.com', userId: 77, expOffsetSec: 3600 });
  const validRefresh = makeJwt({ sub: 'alice@bnxmail.com', userId: 77, expOffsetSec: 86400 });

  upsertAccountInStorage(localStorage, { token: invalidatedJwt, refreshToken: validRefresh, userData: alice });

  const calls = [];
  const client = axios.create({
    adapter: async (config) => {
      calls.push({ url: config.url, auth: config.headers?.Authorization });
      if (config.url.endsWith('/users/me')) {
        if (config.headers?.Authorization === `Bearer ${invalidatedJwt}`) {
          const err = new Error('Unauthorized');
          err.config = config;
          err.response = {
            status: 401,
            data: { success: false, errorCode: 'SESSION_INVALIDATED', message: 'Session invalidated. Please login again.' },
          };
          throw err;
        }
        if (config.headers?.Authorization === `Bearer ${freshJwt}`) {
          return {
            status: 200,
            data: { success: true, data: { ...alice, firstName: 'Alice' } },
            headers: {},
            config,
          };
        }
      }
      if (config.url.endsWith('/auth/refresh')) {
        return {
          status: 200,
          data: { success: true, data: { ...alice, accessToken: freshJwt, refreshToken: validRefresh } },
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected call: ${config.url}`);
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
  });
  const eject = manager.installInterceptors();

  try {
    const valid = await manager.ensureValidAccessTokenForAccount(
      { token: invalidatedJwt, refreshToken: validRefresh, userData: alice },
      { verifyWithBackend: true }
    );
    assert.equal(valid.accessToken, freshJwt);
    assert.equal(localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN), freshJwt);
    assert.equal(calls.filter((c) => c.url.endsWith('/auth/refresh')).length, 1);
  } finally {
    eject();
  }
});

test('clears expired tokens when refresh fails, surfaces standard session-expired message, and preserves revocation notice', async () => {
  const localStorage = createMemoryStorage();
  const alice = { userId: 88, email: 'alice@bnxmail.com', username: 'alice' };
  const expiredToken = makeJwt({ sub: 'alice@bnxmail.com', userId: 88, expOffsetSec: -600 });
  const expiredRefresh = makeJwt({ sub: 'alice@bnxmail.com', userId: 88, expOffsetSec: -120 });
  upsertAccountInStorage(localStorage, { token: expiredToken, refreshToken: expiredRefresh, userData: alice });

  assert.equal(hasValidOrRefreshableSession({ token: expiredToken, refreshToken: expiredRefresh }), false);

  let expiredCallbackMsg = '';
  let networkCalls = 0;
  const client = axios.create({
    adapter: async () => {
      networkCalls += 1;
      throw new Error('Should not send request with expired access and expired refresh token');
    },
  });

  const manager = createAuthSessionManager({
    axiosInstance: client,
    apiBase: 'http://localhost:8080/api',
    localStorageObj: localStorage,
    onSessionExpired: ({ error }) => {
      expiredCallbackMsg = formatSessionExpiredMessage(error);
    },
  });
  const eject = manager.installInterceptors();

  try {
    await assert.rejects(
      () => client.get('http://localhost:8080/api/emails/list', { headers: { Authorization: `Bearer ${expiredToken}` } }),
      (err) => err?.isSessionExpired === true && err.message === SESSION_EXPIRED_MESSAGE
    );
    assert.equal(networkCalls, 0);
    assert.equal(expiredCallbackMsg, SESSION_EXPIRED_MESSAGE);
    assert.equal(localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN), null);
  } finally {
    eject();
  }

  // Pruning removes expired-only accounts before OAuth account-selection renders
  const bob = { userId: 89, email: 'bob@bnxmail.com', username: 'bob' };
  const validToken = makeJwt({ sub: 'bob@bnxmail.com', userId: 89, expOffsetSec: 3600 });
  upsertAccountInStorage(localStorage, { token: expiredToken, refreshToken: expiredRefresh, userData: alice });
  upsertAccountInStorage(localStorage, { token: validToken, refreshToken: '', userData: bob }, );
  const pruned = pruneExpiredSessionsInStorage(localStorage);
  assert.equal(pruned.removedCount, 1);
  assert.equal(pruned.hadExpiredSession, true);
  assert.equal(pruned.accounts.length, 1);
  assert.equal(pruned.accounts[0].userData.email, 'bob@bnxmail.com');

  // Explicit revocation message is preserved by formatSessionExpiredMessage
  const revokedErr = {
    response: {
      status: 401,
      data: {
        errorCode: 'SESSION_REVOKED',
        message: 'Your application access has been revoked. Please sign in again to continue.',
      },
    },
  };
  assert.equal(
    formatSessionExpiredMessage(revokedErr),
    'Your application access has been revoked. Please sign in again to continue.'
  );
});
