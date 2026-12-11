import * as FileSystem from 'expo-file-system/legacy';
import { Buffer } from 'buffer';

export const DEFAULT_DOWNLOAD_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/91.0.4472.120 Mobile Safari/537.36',
};

/**
 * Rewrites Google Drive share/uc URLs to the direct usercontent endpoint so
 * large files skip the HTML virus-scan warning page.
 */
export function resolveGoogleDriveUrl(originalUrl) {
  const raw = String(originalUrl || '').trim();
  if (!raw) return raw;
  const isDrive = /drive\.google\.com/i.test(raw);
  if (!isDrive) return raw;
  const idMatch = raw.match(/[?&]id=([^&]+)/) || raw.match(/\/d\/([^/]+)/);
  if (!idMatch?.[1]) return raw;
  return `https://drive.usercontent.google.com/download?id=${idMatch[1]}&export=download&confirm=t`;
}

/**
 * Checks the first bytes (base64-encoded) against the expected binary format.
 * Rejects HTML error/quota pages saved in place of binary files.
 */
export function matchesMagicHeader(base64Header, fileType) {
  if (!fileType || fileType === 'any') return true;
  if (!base64Header || typeof base64Header !== 'string') return false;

  const buf = Buffer.from(base64Header, 'base64');
  if (fileType === 'sqlite') {
    return buf.toString('ascii', 0, 15) === 'SQLite format 3';
  }
  if (fileType === 'pdf') {
    return buf.toString('ascii', 0, 5) === '%PDF-';
  }
  if (fileType === 'image') {
    const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng =
      buf.length >= 4 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47;
    return isJpeg || isPng;
  }
  return true;
}

/**
 * Computes combined 0..1 progress across a single-step or multi-step download.
 */
export function computePackageProgress(stepIndex, stepProgress, stepWeights) {
  const weights = Array.isArray(stepWeights) && stepWeights.length > 0 ? stepWeights : [1];
  const clampedStep = Math.max(0, Math.min(1, Number(stepProgress) || 0));
  let doneWeight = 0;
  for (let i = 0; i < stepIndex && i < weights.length; i++) {
    doneWeight += weights[i];
  }
  const currentWeight = weights[stepIndex] || 0;
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  return Math.max(0, Math.min(1, (doneWeight + currentWeight * clampedStep) / totalWeight));
}

export async function verifyDownloadedFile(fileUri, { fileType = 'any', minBytes = 1024 } = {}) {
  const info = await FileSystem.getInfoAsync(fileUri);
  if (!info.exists) {
    throw new Error('Downloaded file is missing.');
  }
  if ((info.size || 0) < minBytes) {
    throw new Error('Downloaded file is incomplete.');
  }

  if (fileType && fileType !== 'any') {
    const b64 = await FileSystem.readAsStringAsync(fileUri, {
      encoding: FileSystem.EncodingType.Base64,
      position: 0,
      length: 16,
    });
    if (!matchesMagicHeader(b64, fileType)) {
      throw new Error('Downloaded file is invalid or blocked by the server.');
    }
  }
  return info;
}

export async function removeSqliteSidecars(destUri) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      await FileSystem.deleteAsync(destUri + suffix, { idempotent: true });
    } catch (e) {}
  }
}

export async function promotePartFile(partUri, destUri, options = {}) {
  await verifyDownloadedFile(partUri, options);

  if (options.fileType === 'sqlite') {
    await removeSqliteSidecars(destUri);
  } else {
    await FileSystem.deleteAsync(destUri, { idempotent: true }).catch(() => {});
  }

  try {
    await FileSystem.moveAsync({ from: partUri, to: destUri });
  } catch (moveErr) {
    await FileSystem.deleteAsync(destUri, { idempotent: true }).catch(() => {});
    await FileSystem.copyAsync({ from: partUri, to: destUri });
    await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
  }

  await verifyDownloadedFile(destUri, options);
}

/**
 * Summarizes all download tasks for the global mini-bar and downloads drawer.
 */
export function summarizeDownloadTasks(tasks) {
  const list = Object.values(tasks || {});
  const active = list.filter((t) => t?.status === 'downloading' || t?.status === 'verifying');
  const queued = list.filter((t) => t?.status === 'queued');
  const failed = list.filter((t) => t?.status === 'error');
  const completed = list.filter((t) => t?.status === 'completed');

  const pending = [...active, ...queued];
  const totalPending = pending.length;
  const overallProgress =
    totalPending > 0
      ? pending.reduce((sum, t) => sum + Math.max(0, Math.min(1, Number(t.progress) || 0)), 0) /
        totalPending
      : 0;

  return {
    active,
    queued,
    failed,
    completed,
    visible: [...active, ...queued, ...failed, ...completed],
    totalPending,
    overallProgress,
    hasPending: totalPending > 0,
  };
}
