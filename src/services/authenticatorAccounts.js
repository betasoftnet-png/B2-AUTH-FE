const EMAIL_EXTRACT_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function normalizeAuthenticatorEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function extractAuthenticatorEmail(account) {
  if (!account || typeof account !== 'object') return '';

  const directCandidates = [account.email, account.account];
  for (const candidate of directCandidates) {
    if (typeof candidate === 'string') {
      const match = candidate.trim().match(EMAIL_EXTRACT_REGEX);
      if (match) {
        return normalizeAuthenticatorEmail(match[0]);
      }
    }
  }

  const labelCandidates = [account.accountName, account.name];
  for (const label of labelCandidates) {
    if (typeof label === 'string') {
      const match = label.trim().match(EMAIL_EXTRACT_REGEX);
      if (match) {
        return normalizeAuthenticatorEmail(match[0]);
      }
    }
  }

  return '';
}

export function dedupeAuthenticatorAccounts(accounts = []) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return [];
  }

  const seenIds = new Set();
  const seenFallbackKeys = new Set();
  const result = [];

  for (const item of accounts) {
    if (!item || typeof item !== 'object') continue;

    if (item.id !== undefined && item.id !== null && String(item.id).trim() !== '') {
      const idKey = `id:${String(item.id).trim()}`;
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
      result.push(item);
      continue;
    }

    const name = typeof (item.accountName ?? item.name) === 'string'
      ? (item.accountName ?? item.name).trim().toLowerCase()
      : '';
    const createdAt = item.createdAt != null ? String(item.createdAt) : '';
    const fallbackKey = `fallback:${name}::${createdAt}`;
    if (seenFallbackKeys.has(fallbackKey)) continue;
    seenFallbackKeys.add(fallbackKey);
    result.push(item);
  }

  return result;
}

export function mergeAuthenticatorAccountsForDisplay(accounts = []) {
  const uniqueById = dedupeAuthenticatorAccounts(accounts);
  if (uniqueById.length === 0) {
    return [];
  }

  const grouped = new Map();

  uniqueById.forEach((item, index) => {
    const email = extractAuthenticatorEmail(item);
    const idKey = item.id !== undefined && item.id !== null && String(item.id).trim() !== ''
      ? String(item.id).trim()
      : `idx-${index}`;
    const groupKey = email ? `email:${email}` : `id:${idKey}`;

    if (!grouped.has(groupKey)) {
      grouped.set(groupKey, {
        key: groupKey,
        normalizedEmail: email,
        registrations: [item],
      });
      return;
    }

    grouped.get(groupKey).registrations.push(item);
  });

  return Array.from(grouped.values()).map(({ key, normalizedEmail, registrations }) => {
    const preferred =
      registrations.find((reg) => {
        const label = String(reg.accountName ?? reg.name ?? '').trim();
        return /^bnx auth\s*\(/i.test(label);
      }) || registrations[0];

    return {
      ...preferred,
      key,
      normalizedEmail,
      registrations,
    };
  });
}

export function filterAuthenticatorAccountsForSession({
  items = [],
  ownerToken = '',
  activeToken = '',
  ownerUserId = null,
  activeUserId = null,
} = {}) {
  if (!activeToken) {
    return [];
  }
  if (ownerToken && ownerToken !== activeToken) {
    return [];
  }
  if (ownerUserId != null && activeUserId != null && Number(ownerUserId) !== Number(activeUserId)) {
    return [];
  }
  return dedupeAuthenticatorAccounts(items);
}
