export function buildDisableTwoFactorPayload({ method = 'password', password = '', code = '' } = {}) {
  if (method === 'code') {
    const cleanCode = typeof code === 'string' ? code.trim() : '';
    if (!cleanCode) {
      return {
        valid: false,
        payload: null,
        error: 'Please enter your verification code or recovery code.',
      };
    }
    return {
      valid: true,
      payload: { code: cleanCode },
      error: '',
    };
  }

  const cleanPassword = typeof password === 'string' ? password.trim() : '';
  if (!cleanPassword) {
    return {
      valid: false,
      payload: null,
      error: 'Please enter your account password to disable 2-Step Verification.',
    };
  }

  return {
    valid: true,
    payload: { password: cleanPassword },
    error: '',
  };
}

export async function disableTwoFactorRequest({ axiosInstance, apiBase, accessToken, payload }) {
  if (!accessToken) {
    throw new Error('Authentication required. Please log in again.');
  }
  if (!payload || (!payload.password && !payload.code)) {
    throw new Error('Please provide your password or verification code.');
  }

  const base = (apiBase || '').replace(/\/+$/, '');
  const res = await axiosInstance.post(`${base}/users/2fa/disable`, payload, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res?.data?.success) {
    throw new Error(res?.data?.message || 'Failed to disable 2-Step Verification');
  }

  return res.data;
}
