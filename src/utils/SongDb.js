import * as SQLite from 'expo-sqlite';
import { dbDirectoryOption } from './dbPaths';

let zionDbPromise = null;
let thiruDbPromise = null;

let zionRowsCache = null;
let zionRowsPromise = null;

let thiruRowsCache = null;
let thiruRowsPromise = null;

// Pre-mapped & pre-sorted caches keyed by 'ta' | 'en' so opening a song book is O(1).
const zionPreparedCache = { ta: null, en: null };
const thiruHopePreparedCache = { ta: null, en: null };
const thiruOldPreparedCache = { ta: null, en: null };

export const getZionDb = () => {
  if (!zionDbPromise) zionDbPromise = SQLite.openDatabaseAsync('zion.db', undefined, dbDirectoryOption);
  return zionDbPromise;
};

export const getThiruDb = () => {
  if (!thiruDbPromise) thiruDbPromise = SQLite.openDatabaseAsync('Thirumarai.db', undefined, dbDirectoryOption);
  return thiruDbPromise;
};

function sortBySongNumber(list) {
  return list.sort(
    (a, b) => parseInt(a.song_number || a.id || 0, 10) - parseInt(b.song_number || b.id || 0, 10)
  );
}

function buildZionPrepared(rows, isThanglish) {
  const key = isThanglish ? 'en' : 'ta';
  if (zionPreparedCache[key]) return zionPreparedCache[key];
  const songs = sortBySongNumber(
    (rows || []).map((s) => {
      const catEn = s['category-en'] || s.category_en;
      return {
        ...s,
        title: isThanglish ? (s.title_english ? s.title_english.toString() : s.title_tamil) : s.title_tamil,
        category: isThanglish
          ? catEn
            ? catEn.toString().trim()
            : s.category
              ? s.category.trim()
              : 'Uncategorized'
          : s.category
            ? s.category.trim()
            : 'Uncategorized',
      };
    })
  );
  const categories = ['All', ...Array.from(new Set(songs.map((s) => s.category)))];
  zionPreparedCache[key] = { songs, categories };
  return zionPreparedCache[key];
}

function buildThiruHopePrepared(rows, isThanglish) {
  const key = isThanglish ? 'en' : 'ta';
  if (thiruHopePreparedCache[key]) return thiruHopePreparedCache[key];
  const valid = (rows || []).filter(
    (s) => s.Song_number_by_Nambikaiyen_Geethagal != null && s.Song_number_by_Nambikaiyen_Geethagal !== ''
  );
  const songs = sortBySongNumber(
    valid.map((s) => ({
      ...s,
      id: s.Song_number_by_Nambikaiyen_Geethagal,
      song_number: s.Song_number_by_Nambikaiyen_Geethagal,
      title_tamil: s.song_title_tamil,
      title_english: s.song_title_english,
      title: isThanglish
        ? s.song_title_english
          ? s.song_title_english.toString()
          : s.song_title_tamil
        : s.song_title_tamil,
      lyrics: s.lyrics,
      lyrics_transliteration: s.lyrics_transliteration,
      lyrics_combined: s.lyrics_combined,
    }))
  );
  thiruHopePreparedCache[key] = songs;
  return songs;
}

function buildThiruOldPrepared(rows, isThanglish) {
  const key = isThanglish ? 'en' : 'ta';
  if (thiruOldPreparedCache[key]) return thiruOldPreparedCache[key];
  const valid = (rows || []).filter((s) => s.song_number != null && s.song_number !== '');
  const songs = sortBySongNumber(
    valid.map((s) => ({
      ...s,
      id: s.song_number,
      song_number: s.song_number,
      title_tamil: s.song_title_tamil,
      title_english: s.song_title_english,
      title: isThanglish
        ? s.song_title_english
          ? s.song_title_english.toString()
          : s.song_title_tamil
        : s.song_title_tamil,
      lyrics: s.lyrics,
      lyrics_transliteration: s.lyrics_transliteration,
      lyrics_combined: s.lyrics_combined,
    }))
  );
  thiruOldPreparedCache[key] = songs;
  return songs;
}

async function fetchZionRows() {
  if (zionRowsCache) return zionRowsCache;
  if (!zionRowsPromise) {
    zionRowsPromise = (async () => {
      const db = await getZionDb();
      const result = await db.getAllAsync('SELECT * FROM songs');
      zionRowsCache = result || [];
      buildZionPrepared(zionRowsCache, false);
      return zionRowsCache;
    })().catch((e) => {
      zionRowsPromise = null;
      throw e;
    });
  }
  return zionRowsPromise;
}

async function fetchThiruRows() {
  if (thiruRowsCache) return thiruRowsCache;
  if (!thiruRowsPromise) {
    thiruRowsPromise = (async () => {
      const db = await getThiruDb();
      const tableRes = await db.getAllAsync(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'android_metadata'"
      );
      const tableName =
        tableRes && tableRes.length > 0
          ? tableRes.find((t) => t.name === 'songs' || t.name === 'SongListTable')?.name || tableRes[0].name
          : 'SongListTable';
      const result = await db.getAllAsync(`SELECT * FROM "${tableName}"`);
      thiruRowsCache = result || [];
      buildThiruHopePrepared(thiruRowsCache, false);
      buildThiruOldPrepared(thiruRowsCache, false);
      return thiruRowsCache;
    })().catch((e) => {
      thiruRowsPromise = null;
      throw e;
    });
  }
  return thiruRowsPromise;
}

export const peekZionSongs = (isThanglish) =>
  zionRowsCache ? buildZionPrepared(zionRowsCache, isThanglish).songs : null;

export const peekZionCategories = (isThanglish) =>
  zionRowsCache ? buildZionPrepared(zionRowsCache, isThanglish).categories : null;

export const peekThiruHopeSongs = (isThanglish) =>
  thiruRowsCache ? buildThiruHopePrepared(thiruRowsCache, isThanglish) : null;

export const peekThiruOldSongs = (isThanglish) =>
  thiruRowsCache ? buildThiruOldPrepared(thiruRowsCache, isThanglish) : null;

export const loadZionSongs = async (isThanglish) => {
  const rows = await fetchZionRows();
  return buildZionPrepared(rows, isThanglish).songs;
};

export const loadThiruHopeSongs = async (isThanglish) => {
  const rows = await fetchThiruRows();
  return buildThiruHopePrepared(rows, isThanglish);
};

export const loadThiruOldSongs = async (isThanglish) => {
  const rows = await fetchThiruRows();
  return buildThiruOldPrepared(rows, isThanglish);
};

export const preloadSongBooks = () => {
  fetchZionRows().catch(() => {});
  fetchThiruRows().catch(() => {});
};
