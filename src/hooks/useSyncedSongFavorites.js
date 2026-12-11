import { useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import {
  SONG_FAV_KEYS,
  pushSongFavsToCloud,
  subscribeToSyncUpdates,
} from '../utils/CloudSyncService';

const favoritesCache = new Map();

function setsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const val of a) {
    if (!b.has(val)) return false;
  }
  return true;
}

/**
 * Loads, persists, and cloud-syncs a songbook's favorite song IDs.
 */
export function useSyncedSongFavorites(bookKey, triggerHaptic) {
  const storageKey = SONG_FAV_KEYS[bookKey];
  const [favorites, setFavorites] = useState(() => favoritesCache.get(bookKey) || new Set());

  const loadFavorites = useCallback(async () => {
    try {
      const stored = await AsyncStorage.getItem(storageKey);
      const nextSet = stored
        ? (() => {
            const parsed = JSON.parse(stored);
            return new Set(Array.isArray(parsed) ? parsed : []);
          })()
        : new Set();
      favoritesCache.set(bookKey, nextSet);
      setFavorites((prev) => (setsEqual(prev, nextSet) ? prev : nextSet));
    } catch (e) {
      console.warn('Fav load error', e);
    }
  }, [bookKey, storageKey]);

  useEffect(() => {
    loadFavorites();
    const unsub = subscribeToSyncUpdates(() => {
      loadFavorites();
    });
    return unsub;
  }, [loadFavorites]);

  const toggleFavorite = useCallback(
    async (songId) => {
      if (triggerHaptic) {
        triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
      }
      setFavorites((prev) => {
        const newFavs = new Set(prev);
        if (newFavs.has(songId)) newFavs.delete(songId);
        else newFavs.add(songId);
        favoritesCache.set(bookKey, newFavs);
        const favArray = [...newFavs];
        AsyncStorage.setItem(storageKey, JSON.stringify(favArray)).catch((e) =>
          console.warn(e)
        );
        pushSongFavsToCloud(bookKey, favArray);
        return newFavs;
      });
    },
    [bookKey, storageKey, triggerHaptic]
  );

  return { favorites, toggleFavorite, reloadFavorites: loadFavorites };
}
