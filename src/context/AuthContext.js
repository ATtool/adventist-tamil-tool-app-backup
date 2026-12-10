import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRunningInExpoGo } from 'expo';
import { GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signOut } from 'firebase/auth';
import { auth, WEB_CLIENT_ID, isAdminEmail } from '../../firebaseSetup';
import {
  syncOnGoogleSignIn,
  startCloudSyncListener,
  pushProfileToCloud,
  registerDevicePushToken,
} from '../utils/CloudSyncService';
import {
  AUTH_MODE_KEY,
  LAST_SIGNIN_PROMPT_KEY,
  getAuthEntryState,
} from '../utils/authPromptHelper';

const AuthContext = createContext(null);

function getGoogleSigninModule() {
  if (isRunningInExpoGo()) return null;
  try {
    return require('@react-native-google-signin/google-signin');
  } catch (e) {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState(null); // 'google' | 'guest' | null
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [userName, setUserName] = useState('');
  const [userCountry, setUserCountry] = useState({ name: 'India', flag: '🇮🇳' });
  const [isSigningIn, setIsSigningIn] = useState(false);

  const cloudUnsubRef = useRef(null);
  const googleConfiguredRef = useRef(false);

  const ensureGoogleConfigured = useCallback(() => {
    if (googleConfiguredRef.current) return true;
    const mod = getGoogleSigninModule();
    if (!mod?.GoogleSignin) return false;
    try {
      mod.GoogleSignin.configure({
        webClientId: WEB_CLIENT_ID,
      });
      googleConfiguredRef.current = true;
      return true;
    } catch (e) {
      console.warn('GoogleSignin configure error:', e);
      return false;
    }
  }, []);

  useEffect(() => {
    ensureGoogleConfigured();
    registerDevicePushToken().catch(() => {});

    let initialResolved = false;

    const loadLocalState = async () => {
      try {
        const [savedMode, savedName, savedCountryName, savedCountryFlag] = await Promise.all([
          AsyncStorage.getItem(AUTH_MODE_KEY),
          AsyncStorage.getItem('@user_name'),
          AsyncStorage.getItem('@user_country_name'),
          AsyncStorage.getItem('@user_country_flag'),
        ]);
        if (savedName) setUserName(savedName);
        if (savedCountryName) {
          setUserCountry({ name: savedCountryName, flag: savedCountryFlag || '🇮🇳' });
        }
        if (savedMode === 'guest') {
          setAuthMode('guest');
        }
      } catch (e) {
        console.warn('Auth local load error:', e);
      }
    };

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (cloudUnsubRef.current) {
        cloudUnsubRef.current();
        cloudUnsubRef.current = null;
      }

      if (fbUser) {
        setFirebaseUser(fbUser);
        setAuthMode('google');
        await AsyncStorage.setItem(AUTH_MODE_KEY, 'google');

        const fallbackName = fbUser.displayName || (await AsyncStorage.getItem('@user_name')) || 'Friend';
        setUserName((prev) => prev || fallbackName);

        cloudUnsubRef.current = startCloudSyncListener(fbUser.uid, (profile) => {
          if (profile?.name) setUserName(profile.name);
          if (profile?.countryName) {
            setUserCountry({ name: profile.countryName, flag: profile.countryFlag || '🇮🇳' });
          }
        });
      } else {
        setFirebaseUser(null);
        await loadLocalState();
      }

      if (!initialResolved) {
        initialResolved = true;
        setIsAuthReady(true);
      }
    });

    return () => {
      unsubAuth();
      if (cloudUnsubRef.current) {
        cloudUnsubRef.current();
        cloudUnsubRef.current = null;
      }
    };
  }, [ensureGoogleConfigured]);

  const signInWithGoogle = useCallback(async () => {
    if (isRunningInExpoGo()) {
      Alert.alert(
        'Development / Play Store Build Required',
        'Expo Go-வில் Google Login இயங்காது. Test செய்ய Development Build APK அல்லது Play Store Build-ல் முயற்சிக்கவும்.\n\n(Google Sign-In requires a native Development Build or Play Store build, and cannot run inside Expo Go.)'
      );
      return { success: false, reason: 'expo_go' };
    }

    const mod = getGoogleSigninModule();
    if (!mod?.GoogleSignin || !ensureGoogleConfigured()) {
      Alert.alert('Unavailable', 'Google Sign-In module is not available in this build.');
      return { success: false, reason: 'unavailable' };
    }

    setIsSigningIn(true);
    try {
      await mod.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const response = await mod.GoogleSignin.signIn();

      if (response?.type === 'cancelled') {
        return { success: false, reason: 'cancelled' };
      }

      const idToken = response?.data?.idToken || response?.idToken;
      if (!idToken) {
        throw new Error('Google Sign-In did not return an ID token.');
      }

      const credential = GoogleAuthProvider.credential(idToken);
      const userCred = await signInWithCredential(auth, credential);
      const fbUser = userCred.user;

      const googleName =
        fbUser.displayName ||
        response?.data?.user?.name ||
        '';

      const merged = await syncOnGoogleSignIn(fbUser.uid, googleName, fbUser.email, true);
      if (merged?.profile?.name) {
        setUserName(merged.profile.name);
      }
      if (merged?.profile?.countryName) {
        setUserCountry({
          name: merged.profile.countryName,
          flag: merged.profile.countryFlag || '🇮🇳',
        });
      }
      setAuthMode('google');
      await AsyncStorage.setItem(AUTH_MODE_KEY, 'google');
      registerDevicePushToken().catch(() => {});

      return { success: true, user: fbUser };
    } catch (error) {
      const code = error?.code;
      if (mod?.statusCodes && code === mod.statusCodes.SIGN_IN_CANCELLED) {
        return { success: false, reason: 'cancelled' };
      }
      console.warn('Google Sign-In Error:', error);
      Alert.alert(
        'Google Sign-In Failed',
        error?.message || 'Could not complete Google Sign-In. Please check your internet connection and try again.'
      );
      return { success: false, error };
    } finally {
      setIsSigningIn(false);
    }
  }, [ensureGoogleConfigured]);

  const continueAsGuest = useCallback(async (name, country) => {
    const cleanName = (name || '').trim();
    if (!cleanName) return false;
    await AsyncStorage.setItem(AUTH_MODE_KEY, 'guest');
    await AsyncStorage.setItem(LAST_SIGNIN_PROMPT_KEY, String(Date.now()));
    await AsyncStorage.setItem('@user_name', cleanName);
    if (country?.name) {
      await AsyncStorage.setItem('@user_country_name', country.name);
      await AsyncStorage.setItem('@user_country_flag', country.flag || '🇮🇳');
      setUserCountry({ name: country.name, flag: country.flag || '🇮🇳' });
    }
    setUserName(cleanName);
    setAuthMode('guest');
    return true;
  }, []);

  const continueExistingAsGuest = useCallback(async () => {
    const fallbackName = (userName || '').trim() || (await AsyncStorage.getItem('@user_name')) || 'Friend';
    return continueAsGuest(fallbackName, userCountry);
  }, [userName, userCountry, continueAsGuest]);

  const updateUserName = useCallback(async (newName) => {
    const cleanName = (newName || '').trim();
    if (!cleanName) return false;
    await AsyncStorage.setItem('@user_name', cleanName);
    setUserName(cleanName);
    if (auth.currentUser?.uid) {
      await pushProfileToCloud(auth.currentUser.uid, { name: cleanName });
    }
    return true;
  }, []);

  const updateUserCountry = useCallback(async (country) => {
    if (!country?.name) return;
    await AsyncStorage.setItem('@user_country_name', country.name);
    await AsyncStorage.setItem('@user_country_flag', country.flag || '🇮🇳');
    setUserCountry({ name: country.name, flag: country.flag || '🇮🇳' });
    if (auth.currentUser?.uid) {
      await pushProfileToCloud(auth.currentUser.uid, {
        countryName: country.name,
        countryFlag: country.flag || '🇮🇳',
      });
    }
  }, []);

  const signOutGoogle = useCallback(async () => {
    try {
      if (cloudUnsubRef.current) {
        cloudUnsubRef.current();
        cloudUnsubRef.current = null;
      }
      const mod = getGoogleSigninModule();
      if (mod?.GoogleSignin) {
        try {
          await mod.GoogleSignin.signOut();
        } catch (e) {}
      }
      await signOut(auth);
      await AsyncStorage.setItem(AUTH_MODE_KEY, 'guest');
      await AsyncStorage.setItem(LAST_SIGNIN_PROMPT_KEY, String(Date.now()));
      setFirebaseUser(null);
      setAuthMode('guest');
    } catch (e) {
      console.warn('Sign out error:', e);
    }
  }, []);

  const userEmail = firebaseUser?.email || '';
  const isAdmin = authMode === 'google' && isAdminEmail(userEmail);
  const { needsOnboarding, needsUpgradeChoice } = getAuthEntryState({
    isAuthReady,
    userName,
    authMode,
  });

  return (
    <AuthContext.Provider
      value={{
        isAuthReady,
        authMode,
        firebaseUser,
        userName,
        userEmail,
        userCountry,
        isAdmin,
        isSigningIn,
        needsOnboarding,
        needsUpgradeChoice,
        signInWithGoogle,
        continueAsGuest,
        continueExistingAsGuest,
        updateUserName,
        updateUserCountry,
        signOutGoogle,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
