import { useEffect } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

const LYRICS_KEEP_AWAKE_TAG = 'song-lyrics-card';

/**
 * Keeps the screen awake strictly while a song lyrics card/modal is open
 * and the screen is focused, releasing the lock on close, blur, or unmount.
 */
export function useLyricsKeepAwake(isLyricsOpen) {
  const isFocused = useIsFocused();
  const shouldKeepAwake = Boolean(isLyricsOpen && isFocused);

  useEffect(() => {
    if (shouldKeepAwake) {
      activateKeepAwakeAsync(LYRICS_KEEP_AWAKE_TAG).catch(() => {});
    } else {
      try {
        deactivateKeepAwake(LYRICS_KEEP_AWAKE_TAG);
      } catch (e) {}
    }

    return () => {
      try {
        deactivateKeepAwake(LYRICS_KEEP_AWAKE_TAG);
      } catch (e) {}
    };
  }, [shouldKeepAwake]);
}
