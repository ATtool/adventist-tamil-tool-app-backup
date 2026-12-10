import { ref, set, get, child } from 'firebase/database';
import { db } from '../../firebaseSetup';

/** Shared helpers for creating, uploading, and opening service invitations. */

export const SERVICE_ID_MIN_LENGTH = 4;
export const SERVICE_ID_MAX_LENGTH = 20;
export const SERVICE_JOIN_SCHEME = 'adventisttamil://join?id=';
export const SERVICE_JOIN_WEB = 'https://adventisttamil.app/join?id=';
export const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.adventisttamiltool.adventisttamiltool';

const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function generateServiceCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export function isValidServiceCode(code) {
  const clean = String(code || '').trim();
  return /^[A-Z0-9]+$/.test(clean)
    && clean.length >= SERVICE_ID_MIN_LENGTH
    && clean.length <= SERVICE_ID_MAX_LENGTH;
}

/**
 * Pulls the service ID out of a scanned QR value, a shared link, or a
 * manually typed ID such as "a7b9k2" / "A7B-9K2".
 */
export function extractServiceCode(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';

  const queryMatch = raw.match(/[?&]id=([a-zA-Z0-9]+)/i);
  if (queryMatch?.[1]) return queryMatch[1].toUpperCase();

  const pathMatch = raw.match(/\/join\/([a-zA-Z0-9]+)/i);
  if (pathMatch?.[1]) return pathMatch[1].toUpperCase();

  // A URL without an extractable id is not a valid manual ID.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || /^www\./i.test(raw) || raw.includes('/')) {
    return '';
  }

  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function buildServiceShareMessage({ name, formattedDate, code }) {
  return (
    `🙏 *You're Invited to "${name || 'Worship Service'}"*\n` +
    `📅 Date: ${formattedDate || ''}\n\n` +
    `🔑 *SERVICE ID:* ${code}\n\n` +
    `📲 *Open Directly in the App:*\n` +
    `${SERVICE_JOIN_SCHEME}${code}\n\n` +
    `🌐 *Or open this link:*\n` +
    `${SERVICE_JOIN_WEB}${code}\n\n` +
    `📥 *Don't have the app? Download on Play Store:*\n` +
    PLAY_STORE_URL
  );
}

export async function uploadServiceToCloud(service, code) {
  const sanitized = JSON.parse(JSON.stringify({ ...service, shareId: code }));
  await set(ref(db, `services/${code}`), sanitized);
  return sanitized;
}

export async function fetchSharedService(code) {
  const snapshot = await get(child(ref(db), `services/${code}`));
  return snapshot.exists() ? snapshot.val() : null;
}

export function normalizeSharedService(data, code) {
  const safe = data && typeof data === 'object' ? data : {};
  return {
    ...safe,
    id: safe.id || `shared-${code}`,
    shareId: safe.shareId || code,
    name: safe.name || 'Worship Service',
    date: safe.date || new Date().toISOString(),
    agenda: Array.isArray(safe.agenda) ? safe.agenda : [],
  };
}
