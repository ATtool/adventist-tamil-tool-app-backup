import * as SQLite from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import { dbPath, dbDirectoryOption } from './dbPaths';

/**
 * Shared, long-lived connection for the Strong's Concordance database.
 *
 * Why a singleton:
 *  - The screen used to open the file on focus and close it on unmount. Under
 *    Expo SDK 58 / RN 0.88 that pattern races the async queries that are still
 *    in flight (close while stepping) and leaks native handles. That is what
 *    made the screen sometimes fail to load and sometimes kill the app.
 *  - Keeping one connection alive makes every re-entry instant and lets SQLite
 *    keep its page cache warm.
 *
 * The module also applies read-optimised PRAGMAs and creates the missing
 * indexes once per install. The concordance file is downloaded (not bundled),
 * so we cannot rely on it already having indexes.
 */

export const CONCORDANCE_DB_FILENAME = 'bible_concordance_final.db';
export const CONCORDANCE_DB_PATH = dbPath(CONCORDANCE_DB_FILENAME);
// The download is ~13 MB. Anything smaller is an incomplete/HTML download.
export const CONCORDANCE_MIN_BYTES = 13000000;

const CHAPTER_CACHE_LIMIT = 4;
const MAX_CONTEXT_VERSES = 60;

const CHAPTER_QUERY =
  'SELECT book_id, chapter, verse, tagged_text FROM bible_verses WHERE book_id = ? AND chapter = ? ORDER BY verse ASC;';

const chapterCache = new Map();

let dbPromise = null;
let indexesEnsured = false;

const INDEX_STATEMENTS = [
  // Main reading query: WHERE book_id = ? AND chapter = ? ORDER BY verse.
  'CREATE INDEX IF NOT EXISTS idx_conc_bible_verses_bcv ON bible_verses (book_id, chapter, verse);',
  // Strong's lookups by id.
  'CREATE INDEX IF NOT EXISTS idx_conc_greek_strongs_id ON greek_concordance_mappings (strongs_id);',
  'CREATE INDEX IF NOT EXISTS idx_conc_hebrew_strongs_id ON hebrew_concordance_mappings (strongs_id);',
  // "Browse by letter" uses UPPER(SUBSTR(LTRIM(kjv_translations), 1, 1)); an
  // expression index turns that full scan into an index seek.
  'CREATE INDEX IF NOT EXISTS idx_conc_greek_first_letter ON greek_concordance_mappings (upper(substr(ltrim(kjv_translations), 1, 1)));',
  'CREATE INDEX IF NOT EXISTS idx_conc_hebrew_first_letter ON hebrew_concordance_mappings (upper(substr(ltrim(kjv_translations), 1, 1)));',
];

const normalizeStrongs = (id) => (id ? String(id).trim().toUpperCase().replace(/\s+/g, '') : '');

const padStrongs = (id) => {
  const clean = normalizeStrongs(id);
  if (!clean) return '';
  const letter = clean.charAt(0);
  const num = clean.slice(1);
  if (isNaN(num) || num === '') return clean;
  return `${letter}${num.padStart(4, '0')}`;
};

const isBrokenConnectionError = (error) => {
  const message = String(error?.message || error || '').toLowerCase();
  return (
    message.includes('closed') ||
    message.includes('nullpointer') ||
    message.includes('native database') ||
    message.includes('prepareasync') ||
    message.includes('not open') ||
    message.includes('finalized') ||
    message.includes('accessclosedresource')
  );
};

async function configureConnection(db) {
  // WAL is persistent in the file; the rest are per-connection. Keep the page
  // cache modest so low-RAM Android devices do not get pushed into OOM.
  const pragmas = [
    'PRAGMA journal_mode = WAL;',
    'PRAGMA synchronous = NORMAL;',
    'PRAGMA temp_store = MEMORY;',
    'PRAGMA cache_size = -6000;', // ~6 MB
    'PRAGMA mmap_size = 67108864;', // 64 MB read-only mmap
    'PRAGMA busy_timeout = 5000;',
    'PRAGMA foreign_keys = OFF;',
  ];
  for (const pragma of pragmas) {
    try {
      await db.execAsync(pragma);
    } catch (e) {
      // A pragma that the bundled SQLite does not support must not stop the app.
    }
  }
}

/**
 * One-time (per app session) integrity audit. `quick_check` scans the b-tree
 * structure without validating every index entry, so it is cheap on a 13 MB
 * file. A corrupt download is the main reason the screen used to show an empty
 * list or crash while reading.
 */
async function findCorruption(db) {
  try {
    const rows = await db.getAllAsync('PRAGMA quick_check;');
    const messages = (rows || [])
      .map((row) => row.quick_check)
      .filter((message) => typeof message === 'string' && message.length > 0);
    if (messages.length && messages.some((message) => message.toLowerCase() !== 'ok')) {
      return messages.join('; ');
    }
  } catch (e) {
    // If quick_check itself cannot run, let the normal queries report the error.
  }
  return null;
}

async function ensureIndexes(db) {
  // Only build indexes for tables that actually exist (a partial download or a
  // future schema change must not break the screen).
  let tableNames = [];
  try {
    const rows = await db.getAllAsync("SELECT name FROM sqlite_master WHERE type = 'table';");
    tableNames = (rows || []).map((row) => row.name);
  } catch (e) {
    return;
  }
  const hasTable = (name) => tableNames.includes(name);

  for (const sql of INDEX_STATEMENTS) {
    const table = sql.match(/ON\s+([a-zA-Z0-9_]+)/)?.[1];
    if (table && !hasTable(table)) continue;
    try {
      await db.execAsync(sql);
    } catch (e) {
      // Ignore individual index failures; queries still work without them.
    }
  }

  // Refresh the query planner statistics after creating the indexes.
  try {
    await db.execAsync('PRAGMA optimize;');
  } catch (e) {}

  // Move the new index pages out of the WAL so the main file stays complete
  // and the WAL does not grow on a read-only workload.
  try {
    await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch (e) {}
}

async function openConcordanceDb() {
  // Never open a missing/short file: expo-sqlite would silently create an empty
  // database, and the screen would look "working" but always return no rows.
  const info = await FileSystem.getInfoAsync(CONCORDANCE_DB_PATH);
  if (!info.exists || (info.size ?? 0) < CONCORDANCE_MIN_BYTES) {
    throw new Error('The Concordance database is missing or incomplete. Download it from this screen.');
  }

  const db = await SQLite.openDatabaseAsync(
    CONCORDANCE_DB_FILENAME,
    // Isolate this handle from any other connection that might be cached for
    // the same path. We keep it alive for the whole app session.
    { useNewConnection: true },
    dbDirectoryOption
  );

  await configureConnection(db);

  if (!indexesEnsured) {
    const corruption = await findCorruption(db);
    if (corruption) {
      try {
        await db.closeAsync();
      } catch (e) {}
      throw new Error(
        `The Concordance database is damaged (${corruption}). Delete it from Settings → Manage Storage and download it again.`
      );
    }
    await ensureIndexes(db);
    indexesEnsured = true;
  }

  return db;
}

export function getConcordanceDb() {
  if (!dbPromise) {
    dbPromise = openConcordanceDb().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function closeConcordanceDb() {
  const pending = dbPromise;
  dbPromise = null;
  indexesEnsured = false;
  chapterCache.clear();

  if (!pending) return;
  try {
    const db = await pending;
    await db.closeAsync();
  } catch (e) {
    // Already closed / failed to open — nothing else to do.
  }
}

/**
 * Run a query on the shared connection and self-heal once if the native handle
 * was closed underneath us (e.g. after a fast refresh or a database delete).
 */
async function withDb(task) {
  try {
    return await task(await getConcordanceDb());
  } catch (error) {
    if (!isBrokenConnectionError(error)) throw error;
    await closeConcordanceDb();
    return task(await getConcordanceDb());
  }
}

export async function getChapterVerses(bookId, chapter) {
  const key = `${bookId}:${chapter}`;
  const cached = chapterCache.get(key);
  if (cached) {
    // Refresh LRU position.
    chapterCache.delete(key);
    chapterCache.set(key, cached);
    return cached;
  }

  const rows =
    (await withDb((db) => db.getAllAsync(CHAPTER_QUERY, [bookId, chapter]))) || [];

  chapterCache.set(key, rows);
  while (chapterCache.size > CHAPTER_CACHE_LIMIT) {
    chapterCache.delete(chapterCache.keys().next().value);
  }
  return rows;
}

export async function getMaxVerse(bookId, chapter) {
  const rows = await withDb((db) =>
    db.getAllAsync(
      'SELECT MAX(verse) AS maxVerse FROM bible_verses WHERE book_id = ? AND chapter = ?;',
      [bookId, chapter]
    )
  );
  return rows?.[0]?.maxVerse || 0;
}

/**
 * Fetch a Strong's entry in a single round-trip. Tries the padded (G05485),
 * unpadded (G5485) and numeric (5485) formats that exist in different builds.
 */
export async function getStrongsEntry(rawId) {
  const isGreek = String(rawId).toUpperCase().startsWith('G');
  const table = isGreek ? 'greek_concordance_mappings' : 'hebrew_concordance_mappings';
  const padded = padStrongs(rawId);
  const unpadded = normalizeStrongs(rawId);
  const stripped = `${unpadded.charAt(0)}${parseInt(unpadded.slice(1), 10)}`;
  const candidates = [...new Set([padded, unpadded, stripped].filter(Boolean))];

  if (!candidates.length) return { isGreek, row: null, displayId: '' };

  const placeholders = candidates.map(() => '?').join(', ');
  const rows = await withDb((db) =>
    db.getAllAsync(`SELECT * FROM ${table} WHERE strongs_id IN (${placeholders}) LIMIT 3;`, candidates)
  );

  if (!rows || rows.length === 0) {
    return { isGreek, row: null, displayId: padded };
  }

  const byId = new Map(rows.map((row) => [String(row.strongs_id), row]));
  const row = candidates.map((candidate) => byId.get(candidate)).find(Boolean) || rows[0];
  return { isGreek, row, displayId: padded };
}

/**
 * Resolve many verse references with ONE query instead of one query per verse.
 * The old implementation fired up to 60 sequential queries, which is the main
 * reason the definition sheet felt frozen.
 */
export async function getVersesForRefs(refs, limit = MAX_CONTEXT_VERSES) {
  const valid = (refs || [])
    .filter(
      (ref) =>
        Number.isFinite(ref?.b) && Number.isFinite(ref?.c) && Number.isFinite(ref?.v)
    )
    .slice(0, limit);

  if (!valid.length) return [];

  const clauses = valid.map(() => '(book_id = ? AND chapter = ? AND verse = ?)').join(' OR ');
  const params = valid.flatMap((ref) => [ref.b, ref.c, ref.v]);

  const rows = await withDb((db) =>
    db.getAllAsync(
      `SELECT book_id, chapter, verse, tagged_text FROM bible_verses WHERE ${clauses};`,
      params
    )
  );

  const byRef = new Map(
    (rows || []).map((row) => [`${row.book_id}:${row.chapter}:${row.verse}`, row])
  );

  // Preserve the order of the references list and drop duplicates.
  const seen = new Set();
  const ordered = [];
  for (const ref of valid) {
    const key = `${ref.b}:${ref.c}:${ref.v}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = byRef.get(key);
    if (row) ordered.push(row);
  }
  return ordered;
}

export async function searchConcordance(text) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return [];

  if (/^[HGhg]\s*\d+/.test(cleanText)) {
    const targetId = padStrongs(cleanText);
    const unpadded = normalizeStrongs(cleanText);
    const stripped = `${unpadded.charAt(0)}${parseInt(unpadded.slice(1), 10)}`;
    const query = `
      SELECT strongs_id, kjv_translations as word_use FROM greek_concordance_mappings
      WHERE strongs_id = ? OR strongs_id = ? OR strongs_id = ?
      UNION
      SELECT strongs_id, kjv_translations as word_use FROM hebrew_concordance_mappings
      WHERE strongs_id = ? OR strongs_id = ? OR strongs_id = ?
      LIMIT 50;
    `;
    const rows = await withDb((db) =>
      db.getAllAsync(query, [targetId, unpadded, stripped, targetId, unpadded, stripped])
    );
    return rows || [];
  }

  const query = `
    SELECT strongs_id, kjv_translations as word_use FROM greek_concordance_mappings WHERE kjv_translations LIKE ?
    UNION
    SELECT strongs_id, kjv_translations as word_use FROM hebrew_concordance_mappings WHERE kjv_translations LIKE ?
    LIMIT 100;
  `;
  const rows = await withDb((db) => db.getAllAsync(query, [`%${cleanText}%`, `%${cleanText}%`]));
  return rows || [];
}

export async function searchByLetter(letter) {
  const upper = String(letter || '').toUpperCase();
  const query = `
    SELECT strongs_id, kjv_translations as word_use FROM greek_concordance_mappings WHERE UPPER(SUBSTR(LTRIM(kjv_translations), 1, 1)) = ?
    UNION
    SELECT strongs_id, kjv_translations as word_use FROM hebrew_concordance_mappings WHERE UPPER(SUBSTR(LTRIM(kjv_translations), 1, 1)) = ?
    LIMIT 200;
  `;
  const rows = await withDb((db) => db.getAllAsync(query, [upper, upper]));
  return rows || [];
}

/**
 * Lightweight health check used by the app when a query fails. It reports the
 * real tables/columns so a bad download can be diagnosed instead of silently
 * showing "no results".
 */
export async function getConcordanceSchemaInfo() {
  return withDb(async (db) => {
    const tables = (await db.getAllAsync("SELECT name FROM sqlite_master WHERE type = 'table';")) || [];
    const counts = {};
    for (const table of tables) {
      try {
        const row = await db.getAllAsync(`SELECT COUNT(*) AS count FROM "${table.name}";`);
        counts[table.name] = row?.[0]?.count ?? 0;
      } catch (e) {
        counts[table.name] = -1;
      }
    }
    return { tables: tables.map((t) => t.name), counts };
  });
}
