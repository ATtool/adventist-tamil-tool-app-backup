import AsyncStorage from '@react-native-async-storage/async-storage';
import { ref, onValue, set } from 'firebase/database';
import { db } from '../../firebaseSetup';

/**
 * Admin-controlled order of the two home-screen content sections.
 *
 * The setting is stored inside the `zoomMeetings` node because that node is
 * the shared public-readable branch of the database (guests can read it).
 * The special child is ignored everywhere meetings are listed/cleaned up.
 */
export const HOME_LAYOUT_DB_PATH = 'zoomMeetings/__homeLayout__';
export const HOME_LAYOUT_SPECIAL_KEY = '__homeLayout__';
export const HOME_LAYOUT_CACHE_KEY = '@home_section_order';

export const HOME_ORDER_ZOOM_FIRST = 'zoom-first';
export const HOME_ORDER_VIDEOS_FIRST = 'videos-first';
export const DEFAULT_HOME_ORDER = HOME_ORDER_ZOOM_FIRST;

export function normalizeHomeOrder(value) {
  return value === HOME_ORDER_VIDEOS_FIRST
    ? HOME_ORDER_VIDEOS_FIRST
    : HOME_ORDER_ZOOM_FIRST;
}

export function isHomeLayoutEntry(id, item) {
  return (
    id === HOME_LAYOUT_SPECIAL_KEY ||
    String(id || '').startsWith('__') ||
    item?.layoutType === 'homeLayout'
  );
}

export async function loadCachedHomeOrder() {
  try {
    const raw = await AsyncStorage.getItem(HOME_LAYOUT_CACHE_KEY);
    return normalizeHomeOrder(raw);
  } catch (e) {
    return DEFAULT_HOME_ORDER;
  }
}

export function subscribeHomeOrder(onOrder, onError) {
  return onValue(
    ref(db, HOME_LAYOUT_DB_PATH),
    (snap) => {
      const order = normalizeHomeOrder(snap.exists() ? snap.val()?.order : null);
      AsyncStorage.setItem(HOME_LAYOUT_CACHE_KEY, order).catch(() => {});
      onOrder(order);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export async function saveHomeOrder(order) {
  const clean = normalizeHomeOrder(order);
  await set(ref(db, HOME_LAYOUT_DB_PATH), {
    layoutType: 'homeLayout',
    order: clean,
    updatedAt: Date.now(),
  });
  await AsyncStorage.setItem(HOME_LAYOUT_CACHE_KEY, clean).catch(() => {});
  return clean;
}
