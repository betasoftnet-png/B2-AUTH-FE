export const RECOVERY_EMAIL_ERROR = 'Please enter a valid recovery email address.';
export const RECOVERY_PHONE_ERROR = 'Please enter a valid mobile number.';

export const COUNTRY_PHONE_RULES = [
  { code: 'IN', label: 'IN (+91)', dialCode: '+91', minDigits: 10, maxDigits: 10, pattern: /^[6-9]\d{9}$/ },
  { code: 'US', label: 'US (+1)', dialCode: '+1', minDigits: 10, maxDigits: 10, pattern: /^[2-9]\d{2}[2-9]\d{6}$/ },
  { code: 'CA', label: 'CA (+1)', dialCode: '+1', minDigits: 10, maxDigits: 10, pattern: /^[2-9]\d{2}[2-9]\d{6}$/ },
  { code: 'GB', label: 'UK (+44)', dialCode: '+44', minDigits: 10, maxDigits: 10, pattern: /^7\d{9}$/ },
  { code: 'AE', label: 'AE (+971)', dialCode: '+971', minDigits: 9, maxDigits: 9, pattern: /^5\d{8}$/ },
  { code: 'SG', label: 'SG (+65)', dialCode: '+65', minDigits: 8, maxDigits: 8, pattern: /^[89]\d{7}$/ },
  { code: 'AU', label: 'AU (+61)', dialCode: '+61', minDigits: 9, maxDigits: 9, pattern: /^4\d{8}$/ },
  { code: 'DE', label: 'DE (+49)', dialCode: '+49', minDigits: 10, maxDigits: 11, pattern: /^1[5-7]\d{8,9}$/ },
  { code: 'FR', label: 'FR (+33)', dialCode: '+33', minDigits: 9, maxDigits: 9, pattern: /^[67]\d{8}$/ },
  { code: 'SA', label: 'SA (+966)', dialCode: '+966', minDigits: 9, maxDigits: 9, pattern: /^5\d{8}$/ },
];

const COUNTRY_RULE_MAP = Object.fromEntries(COUNTRY_PHONE_RULES.map((rule) => [rule.code, rule]));

export function getCountryPhoneRule(countryCode = 'IN') {
  return COUNTRY_RULE_MAP[countryCode] || COUNTRY_RULE_MAP.IN;
}

export function normalizeAccountEmailSet(currentAccountEmails = []) {
  const list = Array.isArray(currentAccountEmails) ? currentAccountEmails : [currentAccountEmails];
  const set = new Set();
  for (const item of list) {
    if (typeof item === 'string') {
      const cleaned = item.trim().toLowerCase();
      if (cleaned) set.add(cleaned);
    }
  }
  return set;
}

export function validateRecoveryEmail(rawEmail, currentAccountEmails = []) {
  const raw = typeof rawEmail === 'string' ? rawEmail : '';
  const trimmed = raw.trim();

  if (raw.length > 0 && trimmed.length === 0) {
    return { valid: false, trimmed: '', error: RECOVERY_EMAIL_ERROR, isEmpty: true };
  }

  if (!trimmed) {
    return { valid: true, trimmed: '', error: '', isEmpty: true };
  }

  // Reject any internal whitespace
  if (/\s/.test(trimmed)) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  // Must have a single '@' separating local-part and domain
  const parts = trimmed.split('@');
  if (parts.length !== 2) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  const [localPart, domainPart] = parts;
  if (!localPart || localPart.length > 64 || !domainPart || domainPart.length > 253) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(localPart)) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  if (
    !domainPart.includes('.') ||
    domainPart.startsWith('.') ||
    domainPart.endsWith('.') ||
    domainPart.includes('..')
  ) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  const domainLabels = domainPart.split('.');
  if (domainLabels.length < 2) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  const labelPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
  for (const label of domainLabels) {
    if (!labelPattern.test(label)) {
      return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
    }
  }

  const tld = domainLabels[domainLabels.length - 1];
  if (!/^[A-Za-z]{2,}$/.test(tld)) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  const accountEmails = normalizeAccountEmailSet(currentAccountEmails);
  if (accountEmails.has(trimmed.toLowerCase())) {
    return { valid: false, trimmed, error: RECOVERY_EMAIL_ERROR, isEmpty: false };
  }

  return { valid: true, trimmed, error: '', isEmpty: false };
}

export function validateRecoveryMobile(rawPhone, countryCode = 'IN') {
  const raw = typeof rawPhone === 'string' ? rawPhone : '';
  const trimmed = raw.trim();

  if (raw.length > 0 && trimmed.length === 0) {
    return { valid: false, digits: '', countryCode, error: RECOVERY_PHONE_ERROR, isEmpty: true };
  }

  if (!trimmed) {
    return { valid: true, digits: '', countryCode, error: '', isEmpty: true };
  }

  // Reject letters and any unsupported special characters (only digits, spaces, and single hyphens allowed)
  if (/[A-Za-z]/.test(trimmed) || !/^[0-9\s-]+$/.test(trimmed)) {
    return { valid: false, digits: '', countryCode, error: RECOVERY_PHONE_ERROR, isEmpty: false };
  }

  if (trimmed.startsWith('-') || trimmed.endsWith('-') || trimmed.includes('--')) {
    return { valid: false, digits: '', countryCode, error: RECOVERY_PHONE_ERROR, isEmpty: false };
  }

  const digits = trimmed.replace(/[\s-]/g, '');
  const rule = getCountryPhoneRule(countryCode);

  if (digits.length < rule.minDigits || digits.length > rule.maxDigits) {
    return { valid: false, digits, countryCode: rule.code, error: RECOVERY_PHONE_ERROR, isEmpty: false };
  }

  // Reject all identical digits (e.g. 0000000000, 1111111111, 9999999999) and 1234567890
  if (/^(\d)\1+$/.test(digits) || digits === '1234567890') {
    return { valid: false, digits, countryCode: rule.code, error: RECOVERY_PHONE_ERROR, isEmpty: false };
  }

  if (!rule.pattern.test(digits)) {
    return { valid: false, digits, countryCode: rule.code, error: RECOVERY_PHONE_ERROR, isEmpty: false };
  }

  return {
    valid: true,
    digits,
    countryCode: rule.code,
    dialCode: rule.dialCode,
    error: '',
    isEmpty: false,
  };
}

export function parseStoredRecoveryPhone(storedPhone) {
  const raw = typeof storedPhone === 'string' ? storedPhone.trim() : '';
  if (!raw) {
    return { countryCode: 'IN', nationalNumber: '' };
  }

  if (raw.startsWith('+')) {
    const compact = '+' + raw.slice(1).replace(/[^\d]/g, '');
    const sortedRules = [...COUNTRY_PHONE_RULES].sort((a, b) => b.dialCode.length - a.dialCode.length);
    for (const rule of sortedRules) {
      if (compact.startsWith(rule.dialCode)) {
        return {
          countryCode: rule.code,
          nationalNumber: compact.slice(rule.dialCode.length),
        };
      }
    }
  }

  const digitsOnly = raw.replace(/[\s-]/g, '');
  if (/^91[6-9]\d{9}$/.test(digitsOnly)) {
    return { countryCode: 'IN', nationalNumber: digitsOnly.slice(2) };
  }

  return { countryCode: 'IN', nationalNumber: raw };
}

export function validateRecoveryForm({
  recoveryEmail = '',
  phoneNumber = '',
  countryCode = 'IN',
  currentAccountEmails = [],
} = {}) {
  const emailResult = validateRecoveryEmail(recoveryEmail, currentAccountEmails);
  const phoneResult = validateRecoveryMobile(phoneNumber, countryCode);
  const hasAtLeastOneValue = !emailResult.isEmpty || !phoneResult.isEmpty;

  return {
    valid: emailResult.valid && phoneResult.valid && hasAtLeastOneValue,
    hasAtLeastOneValue,
    errors: {
      recoveryEmail: emailResult.error,
      phoneNumber: phoneResult.error,
    },
    sanitized: {
      recoveryEmail: emailResult.trimmed,
      phoneNumber: phoneResult.digits,
    },
    emailResult,
    phoneResult,
  };
}
