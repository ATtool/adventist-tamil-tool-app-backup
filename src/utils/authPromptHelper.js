export const AUTH_MODE_KEY = '@auth_mode';
export const LAST_SIGNIN_PROMPT_KEY = '@last_signin_prompt_at';
export const WEEKLY_SIGNIN_PROMPT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Determines which initial login gate (if any) the user should see:
 * - First-time install (no saved userName, not signed in) -> full onboarding
 * - Updated from older Play Store version (has saved userName, no @auth_mode) -> upgrade choice
 */
export function getAuthEntryState({ isAuthReady, userName, authMode }) {
  const hasName = Boolean(String(userName || '').trim());
  const needsOnboarding = Boolean(isAuthReady && !hasName && authMode !== 'google');
  const needsUpgradeChoice = Boolean(isAuthReady && hasName && authMode === null);
  return { needsOnboarding, needsUpgradeChoice };
}

/**
 * Returns true when a guest user should see the weekly Google Sign-In popup.
 */
export function isWeeklySignInPromptDue({
  isAuthReady,
  authMode,
  needsOnboarding,
  needsUpgradeChoice,
  lastPromptAt,
  now = Date.now(),
}) {
  if (!isAuthReady || authMode !== 'guest' || needsOnboarding || needsUpgradeChoice) {
    return false;
  }
  const lastMs = Number(lastPromptAt);
  if (!Number.isFinite(lastMs) || lastMs <= 0) {
    return true;
  }
  return now - lastMs >= WEEKLY_SIGNIN_PROMPT_MS;
}
