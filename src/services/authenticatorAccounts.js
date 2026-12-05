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
