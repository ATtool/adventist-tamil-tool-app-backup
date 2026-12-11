import { navigationRef } from '../navigation/MainNavigation';

// Screens that live inside the bottom tab navigator. Navigating to them
// directly from the root throws, because React Navigation only knows
// "MainTabs" at the root level.
export const TAB_SCREENS = ['Home', 'Songs', 'Bible', 'Study', 'Books'];

// Notification payloads that do not map directly to a registered screen.
export const SCREEN_ALIASES = { Updates: 'Home' };

/**
 * Safely navigates to any root stack screen or bottom-tab screen once the
 * root navigation container is ready.
 */
export async function navigateToAppScreen(rawScreen, { waitForReady = false } = {}) {
  if (!rawScreen) return false;
  const screen = SCREEN_ALIASES[rawScreen] || rawScreen;

  if (waitForReady) {
    let attempts = 0;
    while (!navigationRef.isReady() && attempts < 25) {
      await new Promise((r) => setTimeout(r, 200));
      attempts++;
    }
  }

  if (!navigationRef.isReady()) return false;

  try {
    if (TAB_SCREENS.includes(screen)) {
      navigationRef.navigate('MainTabs', { screen });
    } else {
      navigationRef.navigate(screen);
    }
    return true;
  } catch (error) {
    console.warn('App navigation failed:', rawScreen, error);
    return false;
  }
}
