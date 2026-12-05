export function isExternalSessionRevoked(session) {
  if (!session || typeof session !== 'object') return true;
  if (session.revoked === true) return true;
  if (typeof session.status === 'string' && session.status.trim().toLowerCase() === 'revoked') {
    return true;
  }
  return false;
}

export function filterActiveExternalSessions(sessions = []) {
  if (!Array.isArray(sessions) || sessions.length === 0) {
    return [];
  }

  const seenClientKeys = new Set();
  const active = [];

  for (const session of sessions) {
    if (isExternalSessionRevoked(session)) continue;

    const clientKey = session.clientId
      ? `client:${String(session.clientId).trim().toLowerCase()}`
      : `id:${String(session.id)}`;

    if (seenClientKeys.has(clientKey)) continue;
    seenClientKeys.add(clientKey);
    active.push(session);
  }

  return active;
}

export function removeRevokedExternalSessionFromList(sessions = [], revokedSessionId) {
  if (!Array.isArray(sessions) || sessions.length === 0) {
    return [];
  }

  const target = sessions.find((s) => String(s?.id) === String(revokedSessionId));
  const targetClientId = target?.clientId ? String(target.clientId).trim().toLowerCase() : '';

  return sessions.filter((s) => {
    if (!s) return false;
    if (String(s.id) === String(revokedSessionId)) return false;
    if (targetClientId && s.clientId && String(s.clientId).trim().toLowerCase() === targetClientId) {
      return false;
    }
    return !isExternalSessionRevoked(s);
  });
}
