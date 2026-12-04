import axios from 'axios';
import { isCancelledError, isTransientNetworkOrServerError } from './authSession.js';

export const RECOVERY_METHODS = {
  EMAIL: 'EMAIL',
  PHONE: 'PHONE',
};

export const normalizeRecoveryIdentifier = (identifier) => {
  if (typeof identifier !== 'string') return '';
  const trimmed = identifier.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  return `${trimmed}@bnxmail.com`;
};

export const normalizeRecoveryMethod = (method) => {
  if (typeof method !== 'string') return '';
  const upper = method.trim().toUpperCase();
  if (upper === RECOVERY_METHODS.EMAIL || upper === RECOVERY_METHODS.PHONE) {
    return upper;
  }
  return '';
};

export const formatRecoveryError = (err, stage = 'send-otp') => {
  if (isCancelledError(err)) return '';
  if (isTransientNetworkOrServerError(err)) {
    return 'Unable to connect to server. Please check your connection and try again.';
  }

  const rawMsg = typeof err?.response?.data?.message === 'string'
    ? err.response.data.message.trim()
    : (typeof err?.message === 'string' ? err.message.trim() : '');

  if (/please wait\s+\d+\s+seconds/i.test(rawMsg) || /too many/i.test(rawMsg)) {
    return rawMsg;
  }

  if (stage === 'options') {
    if (/identifier is required/i.test(rawMsg)) {
      return 'Please enter your email or username.';
    }
    return 'Unable to find recovery options for this account. Please verify your email or username and try again.';
  }

  if (stage === 'send-otp') {
    if (/validation failed/i.test(rawMsg) || /identifier is required/i.test(rawMsg) || /method is required/i.test(rawMsg)) {
      return 'Please enter a valid account identifier and choose a recovery method.';
    }
    if (/SPRING_MAIL_HOST|SMTP_HOST|smtp configuration is missing|smtp authentication failed/i.test(rawMsg)) {
      return 'Unable to send verification code via email right now. Please try phone recovery or contact support.';
    }
    if (/SMS_PROVIDER_|sms template id is missing|sms service authentication|sms gateway is unavailable/i.test(rawMsg)) {
      return 'Unable to send verification code via SMS right now. Please try email recovery or contact support.';
    }
    if (/user not found|no recovery|invalid recovery method/i.test(rawMsg)) {
      return 'Unable to send verification code. Please check your account details or try another recovery method.';
    }
    if (rawMsg) {
      return rawMsg;
    }
    return 'Unable to send verification code. Please check your account details or try another recovery method.';
  }

  if (stage === 'verify-otp') {
    if (/expired/i.test(rawMsg)) {
      return 'Verification code has expired. Please request a new code.';
    }
    return 'Invalid or expired verification code. Please try again.';
  }

  if (stage === 'reset-password') {
    if (/expired/i.test(rawMsg)) {
      return 'Verification code has expired. Please request a new code.';
    }
    if (/invalid otp/i.test(rawMsg)) {
      return 'Invalid verification code. Please verify your code again.';
    }
    if (/user not found/i.test(rawMsg)) {
      return 'Unable to reset password. Please restart the recovery process.';
    }
    return rawMsg || 'Failed to reset password. Please try again.';
  }

  return 'Unable to process recovery request. Please try again.';
};

export const fetchForgotPasswordOptions = async ({
  axiosInstance = axios,
  apiBase,
  identifier,
}) => {
  const normalizedIdentifier = normalizeRecoveryIdentifier(identifier);
  if (!normalizedIdentifier) {
    const err = new Error('Please enter your email or username.');
    err.isValidationError = true;
    throw err;
  }

  const res = await axiosInstance.get(`${apiBase}/auth/forgot-password/options`, {
    params: { identifier: normalizedIdentifier },
    _skipAuthInterceptor: true,
  });

  if (!res?.data?.success || !res?.data?.data) {
    const err = new Error(res?.data?.message || 'Unable to retrieve recovery options.');
    err.response = { status: 400, data: res?.data };
    throw err;
  }

  return {
    identifier: normalizedIdentifier,
    options: res.data.data,
  };
};

export const sendForgotPasswordOtp = async ({
  axiosInstance = axios,
  apiBase,
  identifier,
  method,
}) => {
  const normalizedIdentifier = normalizeRecoveryIdentifier(identifier);
  const normalizedMethod = normalizeRecoveryMethod(method);

  if (!normalizedIdentifier) {
    const err = new Error('Please enter your email or username.');
    err.isValidationError = true;
    throw err;
  }
  if (!normalizedMethod) {
    const err = new Error('Please select a valid recovery method.');
    err.isValidationError = true;
    throw err;
  }

  const res = await axiosInstance.post(
    `${apiBase}/auth/forgot-password/send-otp`,
    {
      identifier: normalizedIdentifier,
      method: normalizedMethod,
    },
    { _skipAuthInterceptor: true }
  );

  if (res?.data?.success === false) {
    const err = new Error(res.data.message || 'Failed to send verification code.');
    err.response = { status: 400, data: res.data };
    throw err;
  }

  return {
    identifier: normalizedIdentifier,
    method: normalizedMethod,
    message: res?.data?.message || 'OTP sent successfully',
  };
};

export const verifyForgotPasswordOtp = async ({
  axiosInstance = axios,
  apiBase,
  identifier,
  otp,
}) => {
  const normalizedIdentifier = normalizeRecoveryIdentifier(identifier);
  const cleanOtp = typeof otp === 'string' ? otp.trim() : '';

  if (!normalizedIdentifier) {
    const err = new Error('Please enter your email or username.');
    err.isValidationError = true;
    throw err;
  }
  if (!/^\d{6}$/.test(cleanOtp)) {
    const err = new Error('Please enter a valid 6-digit verification code.');
    err.isValidationError = true;
    throw err;
  }

  const res = await axiosInstance.post(
    `${apiBase}/auth/forgot-password/verify-otp`,
    {
      identifier: normalizedIdentifier,
      otp: cleanOtp,
    },
    { _skipAuthInterceptor: true }
  );

  if (res?.data?.success === false) {
    const err = new Error(res.data.message || 'Invalid verification code.');
    err.response = { status: 400, data: res.data };
    throw err;
  }

  return {
    identifier: normalizedIdentifier,
    otp: cleanOtp,
    message: res?.data?.message || 'OTP verified successfully',
  };
};

export const resetForgotPassword = async ({
  axiosInstance = axios,
  apiBase,
  identifier,
  otp,
  newPassword,
}) => {
  const normalizedIdentifier = normalizeRecoveryIdentifier(identifier);
  const cleanOtp = typeof otp === 'string' ? otp.trim() : '';

  if (!normalizedIdentifier || !cleanOtp || !newPassword) {
    const err = new Error('Missing required password reset details.');
    err.isValidationError = true;
    throw err;
  }

  const res = await axiosInstance.post(
    `${apiBase}/auth/reset-password`,
    {
      identifier: normalizedIdentifier,
      otp: cleanOtp,
      newPassword,
    },
    { _skipAuthInterceptor: true }
  );

  if (res?.data?.success === false) {
    const err = new Error(res.data.message || 'Failed to reset password.');
    err.response = { status: 400, data: res.data };
    throw err;
  }

  return {
    identifier: normalizedIdentifier,
    message: res?.data?.message || 'Password reset successfully',
  };
};
