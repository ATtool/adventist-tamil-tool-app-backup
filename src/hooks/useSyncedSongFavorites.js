import { useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import {
  SONG_FAV_KEYS,
  pushSongFavsToCloud,
  subscribeToSyncUpdates,
} from '../utils/CloudSyncService';

/**
 * Loads, persists, and cloud-syncs a songbook's favorite song IDs.
 */
export function useSyncedSongFavorites(bookKey, triggerHaptic) {
  const storageKey = SONG_FAV_KEYS[bookKey];
  const [favorites, setFavorites] = useState(() => new Set());

  const loadFavorites = useCallback(async () => {
    try {
      const stored = await AsyncStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        setFavorites(new Set(Array.isArray(parsed) ? parsed : []));
      } else {
        setFavorites(new Set());
      }
    } catch (e) {
      console.warn('Fav load error', e);
    }
  }, [storageKey]);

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
