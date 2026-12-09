import AsyncStorage from '@react-native-async-storage/async-storage';
import { ref, get, set, update, onValue } from 'firebase/database';
import * as Notifications from 'expo-notifications';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';
import { auth, db } from '../../firebaseSetup';
import { getSafeDb, querySync } from './DatabaseManager';
import appConfig from '../../app.json';

export const SONG_FAV_KEYS = {
  zion: '@zion_favs',
  thirumarai: '@thirumarai_favs',
  thirumarai_old: '@thirumarai_old_favs',
  custom_songs: '@custom_songs_favs',
  othersongs: '@othersongs_favs',
};

const DEVICE_ID_STORAGE_KEY = '@push_device_id';
const syncListeners = new Set();

export const subscribeToSyncUpdates = (listener) => {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
};

export const emitSyncUpdate = (payload = {}) => {
  syncListeners.forEach((cb) => {
    try {
      cb(payload);
    } catch (e) {
      console.warn('Sync listener error:', e);
    }
  });
};

const parseVerseKey = (key) => {
  const parts = String(key).split('_');
  if (parts.length !== 3) return null;
  const book_id = Number(parts[0]);
  const chapter = Number(parts[1]);
  const verse = Number(parts[2]);
  if (!Number.isFinite(book_id) || !Number.isFinite(chapter) || !Number.isFinite(verse)) {
    return null;
  }
  return { book_id, chapter, verse };
};

export const readLocalSongFavs = async () => {
  const result = {};
  for (const [bookKey, storageKey] of Object.entries(SONG_FAV_KEYS)) {
    try {
      const raw = await AsyncStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      result[bookKey] = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      result[bookKey] = [];
    }
  }
  return result;
};

export const readLocalBibleData = () => {
  const favoritesMap = {};
  const highlightsMap = {};
  try {
    const favRows = querySync('UserData.db', 'SELECT book_id, chapter, verse FROM favorites') || [];
    for (const row of favRows) {
      favoritesMap[`${row.book_id}_${row.chapter}_${row.verse}`] = true;
    }
  } catch (e) {
    console.warn('Could not read local Bible favorites:', e);
  }

  try {
    const hlRows = querySync('UserData.db', 'SELECT book_id, chapter, verse, color FROM highlights') || [];
    for (const row of hlRows) {
      if (row.color) {
        highlightsMap[`${row.book_id}_${row.chapter}_${row.verse}`] = String(row.color);
      }
    }
  } catch (e) {
    console.warn('Could not read local Bible highlights:', e);
  }

  return { favoritesMap, highlightsMap };
};

export const applyCloudSongFavsToLocal = async (cloudSongFavs) => {
  if (!cloudSongFavs || typeof cloudSongFavs !== 'object') return;
  for (const [bookKey, storageKey] of Object.entries(SONG_FAV_KEYS)) {
    const arr = Array.isArray(cloudSongFavs[bookKey]) ? cloudSongFavs[bookKey] : [];
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(arr));
    } catch (e) {
      console.warn(`Could not save ${storageKey}:`, e);
    }
  }
};

export const applyCloudBibleDataToLocal = (cloudFavsMap, cloudHighlightsMap) => {
  try {
    const userDb = getSafeDb('UserData.db');
    const favEntries = Object.entries(cloudFavsMap || {}).filter(([, val]) => Boolean(val));
    const hlEntries = Object.entries(cloudHighlightsMap || {}).filter(([, val]) => Boolean(val));

    userDb.withTransactionSync(() => {
      userDb.runSync('DELETE FROM favorites');
      for (const [key] of favEntries) {
        const parsed = parseVerseKey(key);
        if (parsed) {
          userDb.runSync(
            'INSERT INTO favorites (book_id, chapter, verse) VALUES (?, ?, ?)',
            [parsed.book_id, parsed.chapter, parsed.verse]
          );
        }
      }

      userDb.runSync('DELETE FROM highlights');
      for (const [key, color] of hlEntries) {
        const parsed = parseVerseKey(key);
        if (parsed && color) {
          userDb.runSync(
            'INSERT INTO highlights (book_id, chapter, verse, color) VALUES (?, ?, ?, ?)',
            [parsed.book_id, parsed.chapter, parsed.verse, String(color)]
          );
        }
      }
    });
  } catch (e) {
    console.warn('Could not apply cloud Bible data locally:', e);
  }
};

/**
 * Merges local guest favorites/highlights with existing cloud account data on Google Sign-In,
 * saves the merged state to Firebase RTDB, and applies it back locally so nothing is lost.
 */
export const syncOnGoogleSignIn = async (uid, googleDisplayName, googleEmail, mergeLocal = true) => {
  if (!uid) return null;
  const userRef = ref(db, `users/${uid}`);
  const snapshot = await get(userRef);
  const cloud = snapshot.exists() ? snapshot.val() : {};

  const localName = (await AsyncStorage.getItem('@user_name')) || '';
  const localCountryName = (await AsyncStorage.getItem('@user_country_name')) || 'India';
  const localCountryFlag = (await AsyncStorage.getItem('@user_country_flag')) || '🇮🇳';

  const resolvedName =
    (cloud.profile?.name && cloud.profile.name.trim()) ||
    (googleDisplayName && googleDisplayName.trim()) ||
    (localName && localName.trim()) ||
    'Friend';

  const resolvedProfile = {
    name: resolvedName,
    email: googleEmail || cloud.profile?.email || '',
    countryName: cloud.profile?.countryName || localCountryName,
    countryFlag: cloud.profile?.countryFlag || localCountryFlag,
    updatedAt: Date.now(),
  };

  // Merge song favorites
  const localSongs = mergeLocal ? await readLocalSongFavs() : {};
  const cloudSongs = cloud.songFavs || {};
  const mergedSongs = {};
  for (const bookKey of Object.keys(SONG_FAV_KEYS)) {
    const cloudList = Array.isArray(cloudSongs[bookKey]) ? cloudSongs[bookKey] : [];
    const localList = Array.isArray(localSongs[bookKey]) ? localSongs[bookKey] : [];
    mergedSongs[bookKey] = Array.from(new Set([...cloudList, ...localList]));
  }

  // Merge Bible favorites & highlights
  const localBible = mergeLocal ? readLocalBibleData() : { favoritesMap: {}, highlightsMap: {} };
  const mergedBibleFavs = {
    ...(localBible.favoritesMap || {}),
    ...(cloud.bibleFavorites || {}),
  };
  const mergedBibleHighlights = {
    ...(localBible.highlightsMap || {}),
    ...(cloud.bibleHighlights || {}),
  };

  const mergedPayload = {
    profile: resolvedProfile,
    songFavs: mergedSongs,
    bibleFavorites: mergedBibleFavs,
    bibleHighlights: mergedBibleHighlights,
  };

  await set(userRef, mergedPayload);

  await AsyncStorage.setItem('@user_name', resolvedProfile.name);
  await AsyncStorage.setItem('@user_country_name', resolvedProfile.countryName);
  await AsyncStorage.setItem('@user_country_flag', resolvedProfile.countryFlag);
  await applyCloudSongFavsToLocal(mergedSongs);
  applyCloudBibleDataToLocal(mergedBibleFavs, mergedBibleHighlights);
  emitSyncUpdate({ type: 'full', profile: resolvedProfile });

  return mergedPayload;
};

export const startCloudSyncListener = (uid, onProfileChange) => {
  if (!uid) return () => {};
  const userRef = ref(db, `users/${uid}`);
  const unsubscribe = onValue(
    userRef,
    async (snapshot) => {
      if (!snapshot.exists()) return;
      const cloud = snapshot.val() || {};

      if (cloud.profile?.name) {
        await AsyncStorage.setItem('@user_name', cloud.profile.name);
        if (cloud.profile.countryName) {
          await AsyncStorage.setItem('@user_country_name', cloud.profile.countryName);
        }
        if (cloud.profile.countryFlag) {
          await AsyncStorage.setItem('@user_country_flag', cloud.profile.countryFlag);
        }
        if (typeof onProfileChange === 'function') {
          onProfileChange(cloud.profile);
        }
      }

      if (cloud.songFavs) {
        await applyCloudSongFavsToLocal(cloud.songFavs);
      }

      applyCloudBibleDataToLocal(cloud.bibleFavorites || {}, cloud.bibleHighlights || {});
      emitSyncUpdate({ type: 'realtime', profile: cloud.profile });
    },
    (error) => {
      console.warn('Cloud sync listener error:', error);
    }
  );
  return unsubscribe;
};

export const pushProfileToCloud = async (uid, patch) => {
  if (!uid || !patch) return;
  try {
    await update(ref(db, `users/${uid}/profile`), {
      ...patch,
      updatedAt: Date.now(),
    });
  } catch (e) {
    console.warn('Failed to push profile to cloud:', e);
  }
};

export const pushSongFavsToCloud = async (bookKey, favIds) => {
  const uid = auth.currentUser?.uid;
  if (!uid || !SONG_FAV_KEYS[bookKey]) return;
  try {
    await set(ref(db, `users/${uid}/songFavs/${bookKey}`), Array.isArray(favIds) ? favIds : []);
  } catch (e) {
    console.warn(`Failed to sync ${bookKey} favs:`, e);
  }
};

export const pushBibleDataToCloud = async () => {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    const { favoritesMap, highlightsMap } = readLocalBibleData();
    await update(ref(db, `users/${uid}`), {
      bibleFavorites: favoritesMap,
      bibleHighlights: highlightsMap,
    });
  } catch (e) {
    console.warn('Failed to sync Bible data to cloud:', e);
  }
};

export const registerDevicePushToken = async () => {
  if (isRunningInExpoGo()) return null;
  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;

    if (Platform.OS === 'android') {
      try {
        await Notifications.setNotificationChannelAsync('zoom-meetings', {
          name: 'Zoom Meetings & Updates',
          importance: Notifications.AndroidImportance.HIGH,
        });
      } catch (e) {}
    }

    const projectId = appConfig?.expo?.extra?.eas?.projectId;
    const tokenRes = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    const token = tokenRes?.data;
    if (!token) return null;

    let deviceId = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!deviceId) {
      deviceId = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
    }

    await set(ref(db, `pushTokens/${deviceId}`), {
      token,
      platform: Platform.OS,
      updatedAt: Date.now(),
    });
    return token;
  } catch (e) {
    console.warn('Push token registration skipped:', e?.message || e);
    return null;
  }
};
