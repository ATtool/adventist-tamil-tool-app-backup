import MixedText from '../components/MixedText.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, TouchableOpacity, Animated, Easing, Dimensions, TextInput, KeyboardAvoidingView, Platform, FlatList, Modal, Image, ScrollView, Linking, Share, AppState, ActivityIndicator } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSettings } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import { getInputFontFamily } from '../theme/fontUtils';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { isRunningInExpoGo } from 'expo';
import { ref, onValue } from 'firebase/database';
import { db } from '../../firebaseSetup';
import InAppBrowser from '../components/InAppBrowser';
import ZoomMeetingsSection from '../components/ZoomMeetingsSection';
import VideoPromotionsSection from '../components/VideoPromotionsSection';
import { refreshMannaNotificationsIfNeeded } from '../utils/NotificationService';
import {
  LAST_SIGNIN_PROMPT_KEY,
  isWeeklySignInPromptDue,
} from '../utils/authPromptHelper';
import {
  DEFAULT_HOME_ORDER,
  HOME_ORDER_VIDEOS_FIRST,
  loadCachedHomeOrder,
  subscribeHomeOrder,
} from '../utils/homeLayoutHelper';

import appConfig from '../../app.json'; 

const { width, height } = Dimensions.get('window');

// Expo Go's notification channel module currently throws a native
// NullPointerException. Notifications still work through Android's fallback
// channel, so skip channel setup there and keep it for real builds.
// `isRunningInExpoGo()` is the same check expo-notifications uses internally,
// which is more reliable than comparing Constants.executionEnvironment.
const IS_EXPO_GO = isRunningInExpoGo();

const FAB_SIZE = Math.round(Math.min(74, Math.max(52, width * 0.145)));
const FAB_ICON_SIZE = Math.round(FAB_SIZE * 0.46);

const COUNTRIES = [
  { name: 'India', flag: '🇮🇳' }, { name: 'Australia', flag: '🇦🇺' }, { name: 'Canada', flag: '🇨🇦' }, 
  { name: 'France', flag: '🇫🇷' }, { name: 'Germany', flag: '🇩🇪' }, { name: 'Malaysia', flag: '🇲🇾' },
  { name: 'Singapore', flag: '🇸🇬' }, { name: 'Sri Lanka', flag: '🇱🇰' }, { name: 'United Arab Emirates', flag: '🇦🇪' },
  { name: 'United Kingdom', flag: '🇬🇧' }, { name: 'United States', flag: '🇺🇸' }
];

const AnimatedTouchableOpacity = Animated.createAnimatedComponent(TouchableOpacity);

export default function HomeScreen() {
  const navigation = useNavigation();
  // We added `typography` here to pull in our global sizes!
  const { isDark, colors, hapticsEnabled, typography, toggleTheme, resolvedFonts } = useSettings();
  const {
    isAuthReady,
    authMode,
    needsOnboarding,
    needsUpgradeChoice,
    userName,
    isAdmin,
    isSigningIn,
    signInWithGoogle,
    continueAsGuest,
    continueExistingAsGuest,
  } = useAuth();
  const isChecking = !isAuthReady;
  const showOnboarding = needsOnboarding;
  const showUpgradePrompt = needsUpgradeChoice;
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  
  const [isMenuOpen, setIsMenuOpen] = useState(false); 
  const [menuRendered, setMenuRendered] = useState(false);
  const [showMeetingMenu, setShowMeetingMenu] = useState(false);
  const [showSabbathOptions, setShowSabbathOptions] = useState(false);
  const [sabbathSheetRendered, setSabbathSheetRendered] = useState(false);
  const [browserVisible, setBrowserVisible] = useState(false);
  const [browserUrl, setBrowserUrl] = useState('');
  const [browserTitle, setBrowserTitle] = useState('');
  
  const [greeting, setGreeting] = useState('');
  const [currentDateStr, setCurrentDateStr] = useState('');
  
  const [tempName, setTempName] = useState('');
  const [tempCountry, setTempCountry] = useState({ name: 'India', flag: '🇮🇳' });
  const [todayVerse, setTodayVerse] = useState('');
  const [nameInputFocused, setNameInputFocused] = useState(false);

  const [hasReadToday, setHasReadToday] = useState(false);

  const [updates, setUpdates] = useState([]);
  const [isUpdatesTamil, setIsUpdatesTamil] = useState(false);
  const [showAllUpdates, setShowAllUpdates] = useState(false);
  const [showStorePopup, setShowStorePopup] = useState(false);
  const [showWeeklySignInPopup, setShowWeeklySignInPopup] = useState(false);
  const [selectedUpdate, setSelectedUpdate] = useState(null);
  const [homeSectionOrder, setHomeSectionOrder] = useState(DEFAULT_HOME_ORDER);

  const overlayOpenRef = useRef(false);
  overlayOpenRef.current =
    showStorePopup ||
    showAllUpdates ||
    showMeetingMenu ||
    showSabbathOptions ||
    isMenuOpen ||
    showWeeklySignInPopup;
  
  const [, setLastSeenUpdateId] = useState(null);
  const [, setDismissedForcedVersion] = useState(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(20)).current;
  const menuSlideAnim = useRef(new Animated.Value(width)).current; 
  const menuFadeAnim = useRef(new Animated.Value(0)).current;
  const sabbathSlideAnim = useRef(new Animated.Value(height)).current;
  const sabbathBackdropAnim = useRef(new Animated.Value(0)).current;
  
  const cardScales = useRef([...Array(3)].map(() => new Animated.Value(0.8))).current; 
  const cardOpacities = useRef([...Array(3)].map(() => new Animated.Value(0))).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // --- Onboarding welcome animation values (new) ---
  const onboardIconAnim = useRef(new Animated.Value(0)).current;
  const onboardTitleAnim = useRef(new Animated.Value(0)).current;
  const onboardFormAnim = useRef(new Animated.Value(0)).current;
  const onboardButtonAnim = useRef(new Animated.Value(0)).current;
  const nameInputGlow = useRef(new Animated.Value(0)).current;

  const lastNotificationResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (lastNotificationResponse) {
      const screen = lastNotificationResponse.notification.request.content.data?.screen;
      if (screen === 'TodaysManna') {
        navigation.navigate('TodaysManna');
      } else if (screen === 'Updates') {
        setShowAllUpdates(true);
      }
    }
  }, [lastNotificationResponse, navigation]);

  useEffect(() => {
    const unsubUpdates = subscribeToAdminUpdates();
    checkReadStatus();
    setupDailyNotification();

    loadCachedHomeOrder().then(setHomeSectionOrder).catch(() => {});
    const unsubHomeOrder = subscribeHomeOrder(setHomeSectionOrder, (error) => {
      console.warn('Home section order fetch error:', error);
    });
    
    const date = new Date();
    setCurrentDateStr(date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));

    const fetchTodayVerse = async () => {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const dateString = `${year}-${month}-${day}`;

      try {
        let foundVerse = null;
        const savedData = await AsyncStorage.getItem('@manna_data');
        
        if (savedData) {
          try {
            const parsedData = JSON.parse(savedData);
            if (parsedData.devotions && parsedData.devotions[dateString]) {
              foundVerse = parsedData.devotions[dateString].verse;
            }
          } catch (parseError) {
            console.warn("Corrupt local manna data found and cleared.");
            await AsyncStorage.removeItem('@manna_data');
          }
        }
        
        if (!foundVerse) {
          const response = await fetch('https://gist.githubusercontent.com/ATtool/e3a8241e07503969cb06448a32eb4382/raw/manna.json', { headers: { 'Cache-Control': 'no-cache' } });
          if (response.ok) {
            try {
              const rawText = await response.text();
              const json = JSON.parse(rawText.replace(/^\uFEFF/, '').trim());
              await AsyncStorage.setItem('@manna_data', JSON.stringify(json));
              if (json.devotions) {
                refreshMannaNotificationsIfNeeded(json.devotions).catch(() => {});
              }
              if (json.devotions && json.devotions[dateString]) {
                foundVerse = json.devotions[dateString].verse;
              }
            } catch (fetchError) {
              console.warn("Gist JSON has a typo right now. The app will safely wait until you fix it.");
            }
          }
        }
        
        if (foundVerse) {
          let formattedVerse = foundVerse;
          const parts = foundVerse.split(/\n/);
          
          if (parts.length > 1) {
            const reference = parts.pop().replace('-', '').trim();
            const verseText = parts.join(' ').trim();
            formattedVerse = `${reference} - ${verseText}`;
          }
          setTodayVerse(formattedVerse);
        }
      } catch (error) { console.warn("Home Manna Fetch Error:", error); }
    };
    
    fetchTodayVerse();

    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.08, duration: 1200, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 1200, easing: Easing.inOut(Easing.ease), useNativeDriver: true })
      ])
    ).start();

    return () => {
      if (typeof unsubUpdates === 'function') unsubUpdates();
      if (typeof unsubHomeOrder === 'function') unsubHomeOrder();
    };
  }, []);

  useEffect(() => {
    if (isAuthReady && !needsOnboarding && !needsUpgradeChoice) {
      startHomeAnimations();
    }
  }, [isAuthReady, needsOnboarding, needsUpgradeChoice]);

  // Keep the greeting correct when the time of day changes, when returning to
  // the screen, and when the app comes back from the background.
  useEffect(() => {
    setGreetingTime();

    const interval = setInterval(setGreetingTime, 60 * 1000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setGreetingTime();
    });

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (isMenuOpen) {
      setMenuRendered(true);
      menuSlideAnim.setValue(-width * 0.75);
      menuFadeAnim.setValue(0);
      Animated.parallel([
        Animated.spring(menuSlideAnim, {
          toValue: 0,
          damping: 24,
          stiffness: 220,
          mass: 0.8,
          useNativeDriver: true,
        }),
        Animated.timing(menuFadeAnim, {
          toValue: 1,
          duration: 250,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    } else if (menuRendered) {
      Animated.parallel([
        Animated.timing(menuSlideAnim, {
          toValue: -width * 0.75,
          duration: 240,
          easing: Easing.bezier(0.4, 0, 0.2, 1),
          useNativeDriver: true,
        }),
        Animated.timing(menuFadeAnim, {
          toValue: 0,
          duration: 220,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(() => {
        setMenuRendered(false);
      });
    }
  }, [isMenuOpen]);

  useEffect(() => {
    if (showSabbathOptions) {
      setSabbathSheetRendered(true);
      Animated.parallel([
        Animated.timing(sabbathSlideAnim, {
          toValue: 0,
          duration: 380,
          easing: Easing.bezier(0.16, 1, 0.3, 1),
          useNativeDriver: true,
        }),
        Animated.timing(sabbathBackdropAnim, {
          toValue: 1,
          duration: 300,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ]).start();
    } else if (sabbathSheetRendered) {
      Animated.parallel([
        Animated.timing(sabbathSlideAnim, {
          toValue: height,
          duration: 300,
          easing: Easing.bezier(0.4, 0, 1, 1),
          useNativeDriver: true,
        }),
        Animated.timing(sabbathBackdropAnim, {
          toValue: 0,
          duration: 250,
          easing: Easing.in(Easing.ease),
          useNativeDriver: true,
        }),
      ]).start(() => {
        setSabbathSheetRendered(false);
      });
    }
  }, [showSabbathOptions]);

  // Play a nice staggered welcome animation when onboarding or post-update sign-in choice appears
  useEffect(() => {
    if (showOnboarding || showUpgradePrompt) {
      onboardIconAnim.setValue(0);
      onboardTitleAnim.setValue(0);
      onboardFormAnim.setValue(0);
      onboardButtonAnim.setValue(0);

      Animated.stagger(150, [
        Animated.spring(onboardIconAnim, { toValue: 1, friction: 6, tension: 45, useNativeDriver: true }),
        Animated.timing(onboardTitleAnim, { toValue: 1, duration: 550, easing: Easing.out(Easing.exp), useNativeDriver: true }),
        Animated.timing(onboardFormAnim, { toValue: 1, duration: 550, easing: Easing.out(Easing.exp), useNativeDriver: true }),
        Animated.timing(onboardButtonAnim, { toValue: 1, duration: 550, easing: Easing.out(Easing.exp), useNativeDriver: true }),
      ]).start();
    }
  }, [showOnboarding, showUpgradePrompt]);

  // Smoothly highlight the Name input border/glow when it is focused
  useEffect(() => {
    Animated.timing(nameInputGlow, { toValue: nameInputFocused ? 1 : 0, duration: 200, useNativeDriver: false }).start();
  }, [nameInputFocused]);

  const checkReadStatus = async () => {
    const today = new Date().toLocaleDateString('en-US');
    const lastRead = await AsyncStorage.getItem('@last_read_manna_date');
    setHasReadToday(lastRead === today);
  };

  const setupDailyNotification = async () => {
    try {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;

      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== 'granted') return;

      if (Platform.OS === 'android' && !IS_EXPO_GO) {
        try {
          await Notifications.setNotificationChannelAsync('daily-manna', {
            name: 'Daily Devotion',
            importance: Notifications.AndroidImportance.HIGH,
          });
        } catch (channelError) {
          console.warn('Could not create daily notification channel:', channelError);
        }
      }

      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      const hasDaily = scheduled.some(n => n.content.data?.type === 'daily_manna');

      if (!hasDaily) {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: "இன்றைய மன்னா",
            body: "இன்றைய தேவ செய்தியை வாசிக்க நேரம் ஒதுக்குங்கள்.",
            data: { screen: 'TodaysManna', type: 'daily_manna' },
            sound: true,
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DAILY,
            hour: 5,
            minute: 0,
          },
        });
      }
    } catch (error) {
      console.warn('Could not set up the daily notification:', error);
    }
  };

  const isUpdateRequired = (requiredVersion) => {
    if (!requiredVersion) return false;
    const currentVersion = appConfig.expo.version; 
    const currParts = currentVersion.split('.').map(Number);
    const reqParts = requiredVersion.split('.').map(Number);
    for (let i = 0; i < Math.max(currParts.length, reqParts.length); i++) {
      const curr = currParts[i] || 0;
      const req = reqParts[i] || 0;
      if (curr < req) return true; 
      if (curr > req) return false; 
    }
    return false; 
  };

  useFocusEffect(
    useCallback(() => {
      checkReadStatus();

      if (!isChecking && !showOnboarding && !showUpgradePrompt && userName) {
        cardScales.forEach(anim => anim.setValue(0.8));
        cardOpacities.forEach(anim => anim.setValue(0));

        const animations = cardScales.map((anim, index) => {
          return Animated.parallel([
            Animated.spring(anim, { toValue: 1, friction: 6, tension: 50, useNativeDriver: true }),
            Animated.timing(cardOpacities[index], { toValue: 1, duration: 300, useNativeDriver: true })
          ]);
        });

        Animated.stagger(120, animations).start();
      }

      if (!isAuthReady || authMode !== 'guest' || showOnboarding || showUpgradePrompt) {
        return undefined;
      }

      let cancelled = false;
      const timer = setTimeout(async () => {
        try {
          const lastPromptAt = await AsyncStorage.getItem(LAST_SIGNIN_PROMPT_KEY);
          if (cancelled || overlayOpenRef.current) return;
          if (
            isWeeklySignInPromptDue({
              isAuthReady,
              authMode,
              needsOnboarding: showOnboarding,
              needsUpgradeChoice: showUpgradePrompt,
              lastPromptAt,
            })
          ) {
            await AsyncStorage.setItem(LAST_SIGNIN_PROMPT_KEY, String(Date.now()));
            if (!cancelled && !overlayOpenRef.current) {
              setShowWeeklySignInPopup(true);
            }
          }
        } catch (e) {
          console.warn('Weekly sign-in prompt check failed:', e);
        }
      }, 450);

      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [isChecking, isAuthReady, authMode, showOnboarding, showUpgradePrompt, userName])
  );

  const processUpdateList = async (updateList) => {
    setUpdates(updateList);

    const storedLastSeenId = await AsyncStorage.getItem('@last_seen_update_id');
    const storedNotifiedId = await AsyncStorage.getItem('@last_notified_update_id');
    const storedDismissedVersion = await AsyncStorage.getItem('@dismissed_forced_version');

    setLastSeenUpdateId(storedLastSeenId);
    setDismissedForcedVersion(storedDismissedVersion);

    if (updateList.length > 0) {
      const latestId = String(updateList[0].id);

      if (latestId !== storedNotifiedId) {
        const updateTitle = isUpdatesTamil ? updateList[0].titleTa : updateList[0].titleEn;

        try {
          if (Platform.OS === 'android' && !IS_EXPO_GO) {
            try {
              await Notifications.setNotificationChannelAsync('updates', {
                name: 'App Updates',
                importance: Notifications.AndroidImportance.DEFAULT,
              });
            } catch (channelError) {
              console.warn('Could not create updates notification channel:', channelError);
            }
          }

          await Notifications.scheduleNotificationAsync({
            content: {
              title: "New Update / புதிய அறிவிப்பு",
              body: updateTitle,
              data: { screen: 'Updates' },
              sound: true,
            },
            trigger: null,
          });
          await AsyncStorage.setItem('@last_notified_update_id', latestId);
        } catch (notifyError) {
          console.warn('Could not show the update notification:', notifyError);
        }
      }

      const forcedUpdate = updateList.find(item =>
        item.actionType === 'store_update' &&
        item.isForced === true &&
        isUpdateRequired(item.versionRequired)
      );

      if (forcedUpdate && storedDismissedVersion !== forcedUpdate.versionRequired) {
        setSelectedUpdate(forcedUpdate);
        setShowStorePopup(true);
      }
    }
  };

  const subscribeToAdminUpdates = () => {
    AsyncStorage.getItem('@app_notifications_cache')
      .then((cached) => {
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) setUpdates(parsed);
        }
      })
      .catch(() => {});

    const notifsRef = ref(db, 'appNotifications');
    return onValue(
      notifsRef,
      async (snapshot) => {
        try {
          const val = snapshot.exists() ? snapshot.val() : {};
          const updateList = Object.entries(val || {})
            .map(([id, item]) => ({ id, ...(item || {}) }))
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
          await AsyncStorage.setItem('@app_notifications_cache', JSON.stringify(updateList)).catch(() => {});
          await processUpdateList(updateList);
        } catch (error) {
          console.warn("Failed to process updates:", error);
        }
      },
      (error) => {
        console.warn("Failed to fetch updates:", error);
      }
    );
  };

  const handleUpdateAction = (update) => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (update.actionType === 'navigate' && update.targetScreen) {
      setShowAllUpdates(false);
      navigation.navigate(update.targetScreen);
    } else if (update.actionType === 'store_update') {
      if (isUpdateRequired(update.versionRequired)) {
        setSelectedUpdate(update);
        setShowStorePopup(true);
      }
    }
  };

  const openAppStore = () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    if (Platform.OS === 'android') {
      Linking.openURL(`https://play.google.com/store/apps/details?id=${appConfig.expo.android.package}`);
    } else {
      Linking.openURL('itms-apps://itunes.apple.com/app/idYOUR_APPLE_APP_ID'); 
    }
    setShowStorePopup(false);
  };

  const handleShareApp = async () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await Share.share({
        message: "🙏 Check out the Adventist Tamil Tool app! Read the Tamil & English Bible, Songs, Daily Manna, Sabbath School lessons, and more completely offline.\n\n📲 Android : Download now on Google Play\nhttps://play.google.com/store/apps/details?id=com.adventisttamiltool.adventisttamiltool\n\n📲 iPhone : Offline Web-App\nhttps://attool.github.io/ATT-WEB/\nclick this website and click Install button.",
      });
    } catch (error) {
      console.warn("Share App Error:", error);
    }
  };

  const setGreetingTime = () => {
    const hour = new Date().getHours();
    if (hour < 12) setGreeting('Good Morning');
    else if (hour < 18) setGreeting('Good Afternoon');
    else setGreeting('Good Evening');
  };

  const startHomeAnimations = () => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 800, easing: Easing.out(Easing.exp), useNativeDriver: true })
    ]).start();
  };

  const saveUserData = async () => {
    if (!tempName.trim()) return;
    try {
      if (hapticsEnabled) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await continueAsGuest(tempName.trim(), tempCountry);
      setupDailyNotification();
      startHomeAnimations();
    } catch (error) { console.warn(error); }
  };

  const handleGoogleOnboarding = async () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const res = await signInWithGoogle();
    if (res?.success) {
      setupDailyNotification();
      startHomeAnimations();
    }
  };

  const handleUpgradeContinueGuest = async () => {
    try {
      if (hapticsEnabled) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await continueExistingAsGuest();
      setupDailyNotification();
      startHomeAnimations();
    } catch (error) {
      console.warn(error);
    }
  };

  const handleWeeklySignIn = async () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const res = await signInWithGoogle();
    if (res?.success) {
      setShowWeeklySignInPopup(false);
    }
  };

  const isTamilText = (text) => /[\u0B80-\u0BFF]/.test(text);

  const navigateFromMenu = (screenName) => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setIsMenuOpen(false);
    setTimeout(() => { navigation.navigate(screenName); }, 250);
  };

  const openSabbathSchoolLink = () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setShowSabbathOptions(true);
  };

  const openSabbathOption = (url, title) => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setShowSabbathOptions(false);
    setBrowserTitle(title);
    setBrowserUrl(url);
    setTimeout(() => setBrowserVisible(true), 320);
  };

  const renderUpdateItem = (item, index) => {
    const isStoreUpdate = item.actionType === 'store_update';
    const needsUpdate = isStoreUpdate ? isUpdateRequired(item.versionRequired) : false;
    const buttonLabelEn = (isStoreUpdate && !needsUpdate) ? "Up to Date" : item.buttonTextEn;
    const buttonLabelTa = (isStoreUpdate && !needsUpdate) ? "புதுப்பிக்கப்பட்டது" : item.buttonTextTa;

    return (
      <View key={item.id || index} style={[styles.updateItem, { borderBottomColor: index === updates.length - 1 ? 'transparent' : colors.border }]}>
        <View style={{ flex: 1, paddingRight: 10 }}>
          <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: isUpdatesTamil ? 'normal' : 'bold', fontFamily: isUpdatesTamil ? 'Tamil003' : undefined }}>
            {isUpdatesTamil ? item.titleTa : item.titleEn}
          </MixedText>
          <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, marginTop: 4, fontFamily: isUpdatesTamil ? 'Tamil003' : undefined }}>
            {isUpdatesTamil ? item.descTa : item.descEn}
          </MixedText>
        </View>
        <TouchableOpacity 
          style={[styles.updateBtn, { backgroundColor: (isStoreUpdate && !needsUpdate) ? 'transparent' : colors.primary + '20' }]} 
          onPress={() => handleUpdateAction(item)}
          disabled={isStoreUpdate && !needsUpdate} 
        >
          <MixedText style={{ color: (isStoreUpdate && !needsUpdate) ? colors.subtext : colors.primary, fontSize: typography.caption.fontSize, fontWeight: isUpdatesTamil ? 'normal' : 'bold', fontFamily: isUpdatesTamil ? 'Tamil003' : undefined }}>
            {isUpdatesTamil ? buttonLabelTa : buttonLabelEn}
          </MixedText>
        </TouchableOpacity>
      </View>
    );
  };

  const orderedHomeSections =
    homeSectionOrder === HOME_ORDER_VIDEOS_FIRST
      ? [
          <VideoPromotionsSection key="home-videos" />,
          <ZoomMeetingsSection key="home-zoom" />,
        ]
      : [
          <ZoomMeetingsSection key="home-zoom" />,
          <VideoPromotionsSection key="home-videos" />,
        ];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <SafeAreaView style={{ flex: 1 }} edges={['top']}>
        
        <Animated.View style={[styles.header, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <TouchableOpacity onPress={() => { if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setIsMenuOpen(true); }} style={{ marginRight: 8 }}>
              <Ionicons name="menu" size={32} color={isDark ? "#FFFFFF" : "#000000"} />
            </TouchableOpacity>
            <Image source={require('../../assets/logo-256.png')} style={{ width: 44, height: 44, marginRight: 10, borderRadius: 10 }} resizeMode="contain" />
            <View style={{ flex: 1, paddingRight: 15 }}>
              <MixedText numberOfLines={1} adjustsFontSizeToFit style={[styles.greeting, { color: colors.subtext, fontSize: typography.body.fontSize, lineHeight: typography.body.fontSize + 4 }]} allowFontScaling={false}>
                {greeting}{userName ? ', ' : ''}
                {userName && (
                  <MixedText style={{ color: colors.primary, fontFamily: isTamilText(userName) ? 'Tamil003' : undefined, fontSize: typography.body.fontSize + 2 }} allowFontScaling={false}>
                    {userName}
                  </MixedText>
                )}
              </MixedText>
              <MixedText numberOfLines={1} adjustsFontSizeToFit style={[styles.title, { color: colors.text, fontSize: typography.caption.fontSize, lineHeight: typography.caption.fontSize + 4 }]} allowFontScaling={false}>
                Welcome to Adventist Tamil Tool
              </MixedText>
            </View>
            
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <TouchableOpacity onPress={() => { if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); navigation.navigate('Settings'); }}>
                <Ionicons name="settings-outline" size={28} color={isDark ? "#FFFFFF" : "#000000"} />
              </TouchableOpacity>
            </View>
          </View>
        </Animated.View>

        <Animated.ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false} style={{ opacity: fadeAnim, transform: [{ translateY: slideAnim }] }}>

          <AnimatedTouchableOpacity 
            style={[styles.mannaCard, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 15, opacity: cardOpacities[0], transform: [{ scale: cardScales[0] }] }]} 
            onPress={async () => {
              const today = new Date().toLocaleDateString('en-US');
              await AsyncStorage.setItem('@last_read_manna_date', today);
              setHasReadToday(true);
              navigation.navigate('TodaysManna');
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: todayVerse ? 12 : 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={[styles.iconContainerSmall, { backgroundColor: hasReadToday ? 'rgba(48, 209, 88, 0.1)' : 'rgba(255, 159, 10, 0.1)' }]}>
                  <Ionicons name={hasReadToday ? "checkmark-circle" : "sunny"} size={24} color={hasReadToday ? "#30D158" : "#FF9F0A"} />
                </View>
                <View style={{ marginLeft: 15 }}>
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold', includeFontPadding: false }} allowFontScaling={false}>Today's Manna</MixedText>
                  <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, marginTop: 2, includeFontPadding: false }} allowFontScaling={false}>
                    <MixedText style={{ fontFamily: 'Tamil003', fontSize: typography.title.fontSize }}>இன்றைய மன்னா</MixedText> • {currentDateStr}
                  </MixedText>
                </View>
              </View>
              {!hasReadToday && (
                 <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF9F0A', marginRight: 10 }} />
              )}
              <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
            </View>

            {!!todayVerse && (
              <View style={{ marginTop: 2, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
                <MixedText 
                  style={{ color: colors.primary, fontSize: typography.body.fontSize, fontFamily: 'Tamil003', lineHeight: 22, textAlign: 'center' }} 
                  numberOfLines={3}
                  allowFontScaling={false}
                >
                  {todayVerse}
                </MixedText>
              </View>
            )}
          </AnimatedTouchableOpacity>

          <View style={styles.grid}>
            <AnimatedTouchableOpacity style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, opacity: cardOpacities[1], transform: [{ scale: cardScales[1] }] }]} onPress={openSabbathSchoolLink}>
              <View style={[styles.iconContainer, { backgroundColor: 'rgba(48, 209, 88, 0.1)' }]}><Ionicons name="library" size={32} color="#30D158" /></View>
              <MixedText numberOfLines={1} adjustsFontSizeToFit style={[styles.cardTitle, { color: colors.text, fontSize: typography.title.fontSize }]} allowFontScaling={false}>Sabbath School</MixedText>
              <MixedText numberOfLines={1} adjustsFontSizeToFit style={[styles.cardSub, { color: colors.subtext, fontSize: typography.body.fontSize, fontFamily: 'Tamil003', fontWeight: 'normal' }]} allowFontScaling={false}>ஓய்வுநாள் பள்ளி</MixedText>
            </AnimatedTouchableOpacity>

            <AnimatedTouchableOpacity style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, opacity: cardOpacities[2], transform: [{ scale: cardScales[2] }] }]} onPress={() => navigation.navigate('Magazine')}>
              <View style={[styles.iconContainer, { backgroundColor: 'rgba(191, 90, 242, 0.1)' }]}><Ionicons name="newspaper" size={32} color="#BF5AF2" /></View>
              <MixedText numberOfLines={1} adjustsFontSizeToFit style={[styles.cardTitle, { color: colors.text, fontSize: typography.title.fontSize }]} allowFontScaling={false}>Monthly Magazine</MixedText>
              <MixedText numberOfLines={1} adjustsFontSizeToFit style={[styles.cardSub, { color: colors.subtext, fontSize: typography.body.fontSize, fontFamily: 'Tamil003' }]} allowFontScaling={false}>மாதாந்திர இதழ்</MixedText>
            </AnimatedTouchableOpacity>
          </View>

          {orderedHomeSections}
        </Animated.ScrollView>
      </SafeAreaView>

      <Animated.View style={[styles.fabWrapper, { transform: [{ scale: pulseAnim }], shadowColor: colors.primary }]}>
        {Platform.OS === 'android' && (
          <Svg width={FAB_SIZE * 2.4} height={FAB_SIZE * 2.4} style={styles.fabGlowSvg}>
            <Defs>
              <RadialGradient id="fabGlow" cx="50%" cy="50%" r="50%">
                <Stop offset="0%" stopColor={colors.primary} stopOpacity="0.28" />
                <Stop offset="55%" stopColor={colors.primary} stopOpacity="0.10" />
                <Stop offset="100%" stopColor={colors.primary} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Circle cx="50%" cy="50%" r="50%" fill="url(#fabGlow)" />
          </Svg>
        )}
        <TouchableOpacity style={[styles.fab, { backgroundColor: colors.primary, width: FAB_SIZE, height: FAB_SIZE, borderRadius: FAB_SIZE / 2 }]} activeOpacity={0.8} onPress={() => { if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); setShowMeetingMenu(true); }}>
          <Ionicons name="people" size={FAB_ICON_SIZE} color={isDark ? "#000" : "#FFF"} />
        </TouchableOpacity>
      </Animated.View>

      <Modal visible={showAllUpdates} transparent animationType="slide" onRequestClose={() => setShowAllUpdates(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.meetingSheet, { backgroundColor: colors.background, borderColor: colors.border, height: '75%' }]}>
            <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
              <View>
                <MixedText style={{ color: colors.text, fontSize: typography.h1.fontSize, fontWeight: 'bold' }}>All Updates</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, fontFamily: 'Tamil003', marginTop: 2 }}>அனைத்து அறிவிப்புகள்</MixedText>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <TouchableOpacity style={[styles.langToggleBtn, { borderColor: colors.primary, marginRight: 15 }]} onPress={() => setIsUpdatesTamil(!isUpdatesTamil)}>
                  <MixedText style={{ color: colors.primary, fontSize: typography.body.fontSize, fontWeight: 'bold' }}>{isUpdatesTamil ? 'A' : 'த'}</MixedText>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setShowAllUpdates(false)}>
                  <Ionicons name="close-circle" size={32} color={colors.subtext} />
                </TouchableOpacity>
              </View>
            </View>
            
            {updates.length === 0 ? (
              <View style={{ padding: 30, alignItems: 'center' }}>
                <Ionicons name="checkmark-done-circle" size={50} color={colors.subtext} />
                <MixedText style={{ color: colors.subtext, marginTop: 15, fontSize: typography.title.fontSize }}>You are all caught up!</MixedText>
              </View>
            ) : (
              <ScrollView contentContainerStyle={{ padding: 15, paddingBottom: 40 }}>
                {updates.map((item, index) => renderUpdateItem(item, index))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={showStorePopup} transparent animationType="fade" onRequestClose={() => setShowStorePopup(false)}>
        <View style={[styles.modalOverlay, { justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.95)' }]}>
          <View style={[styles.updateAlertBox, { backgroundColor: isDark ? '#121212' : '#FFFFFF', borderColor: colors.border }]}>
            <View style={[styles.iconContainer, { backgroundColor: 'rgba(0, 240, 255, 0.1)', alignSelf: 'center', marginBottom: 20 }]}>
              <Ionicons name="cloud-download" size={32} color={colors.primary} />
            </View>
            <MixedText style={{ color: colors.text, fontSize: typography.h1.fontSize, fontWeight: 'bold', textAlign: 'center', marginBottom: 10 }}>Update Required</MixedText>
            <MixedText style={{ color: colors.subtext, fontSize: typography.title.fontSize, textAlign: 'center', marginBottom: 5 }}>
              Please go to the Store and update the app for more new features.
            </MixedText>
            <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, textAlign: 'center', fontFamily: 'Tamil003', marginBottom: 25 }}>
              புதிய அம்சங்களைப் பெற செயலியைப் புதுப்பிக்கவும்.
            </MixedText>
            
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <TouchableOpacity 
                style={[styles.modalBtn, { backgroundColor: 'transparent', borderColor: colors.border, borderWidth: 1 }]} 
                onPress={async () => {
                  if (selectedUpdate?.versionRequired) {
                    await AsyncStorage.setItem('@dismissed_forced_version', selectedUpdate.versionRequired);
                    setDismissedForcedVersion(selectedUpdate.versionRequired);
                  }
                  setShowStorePopup(false);
                }}
              >
                <MixedText style={{ color: colors.text, fontWeight: 'bold' }}>Later / பிறகு</MixedText>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: colors.card }]} onPress={openAppStore}>
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold' }}>Update Now</MixedText>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={showWeeklySignInPopup} transparent animationType="fade" onRequestClose={() => setShowWeeklySignInPopup(false)}>
        <View style={[styles.modalOverlay, { justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.8)' }]}>
          <View style={[styles.updateAlertBox, { backgroundColor: isDark ? '#12161E' : '#FFFFFF', borderColor: colors.border }]}>
            <View style={[styles.iconContainer, { backgroundColor: 'rgba(219, 68, 55, 0.12)', alignSelf: 'center', marginBottom: 16 }]}>
              <Ionicons name="logo-google" size={28} color="#DB4437" />
            </View>
            <MixedText style={{ color: colors.text, fontSize: typography.h1.fontSize, fontWeight: 'bold', textAlign: 'center', marginBottom: 8 }}>
              Sign in with Google
            </MixedText>
            <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, textAlign: 'center', marginBottom: 6 }}>
              Back up and sync your favorites, Bible highlights, and notes safely across devices.
            </MixedText>
            <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, textAlign: 'center', fontFamily: 'Tamil003', marginBottom: 22 }}>
              உங்கள் பிடித்த பாடல்கள், குறிப்புகள் மற்றும் வசனங்களைப் பாதுகாப்பாக சேமிக்க Google கணக்கில் உள்நுழையுங்கள்.
            </MixedText>

            <TouchableOpacity
              onPress={handleWeeklySignIn}
              disabled={isSigningIn}
              activeOpacity={0.85}
              style={[styles.googleOnboardBtn, { backgroundColor: '#FFFFFF', borderColor: colors.border, marginBottom: 10 }]}
            >
              {isSigningIn ? (
                <ActivityIndicator size="small" color="#1F2937" />
              ) : (
                <>
                  <Ionicons name="logo-google" size={20} color="#DB4437" />
                  <MixedText style={{ color: '#111827', fontWeight: 'bold', fontSize: typography.body.fontSize, marginLeft: 10 }}>
                    Sign in with Google
                  </MixedText>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.guestChoiceBtn, { borderColor: colors.border, paddingVertical: 12 }]}
              onPress={() => setShowWeeklySignInPopup(false)}
              disabled={isSigningIn}
            >
              <MixedText style={{ color: colors.subtext, fontWeight: '600', fontSize: typography.body.fontSize }}>
                Later / பிறகு
              </MixedText>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={showMeetingMenu} transparent animationType="slide" onRequestClose={() => setShowMeetingMenu(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.meetingSheet, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
              <View>
                <MixedText style={{ color: colors.text, fontSize: typography.h1.fontSize, fontWeight: 'bold' }}>Fellowship Services</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontFamily: 'Tamil003', marginTop: 2 }}>ஐக்கிய ஆராதனைகள்</MixedText>
              </View>
              <TouchableOpacity onPress={() => setShowMeetingMenu(false)}><Ionicons name="close-circle" size={32} color={colors.subtext} /></TouchableOpacity>
            </View>
            <TouchableOpacity style={[styles.meetingOption, { borderBottomColor: colors.border }]} onPress={() => { setShowMeetingMenu(false); navigation.navigate('CreateService'); }}>
              <View style={[styles.iconContainerSmall, { backgroundColor: colors.glow, marginRight: 15 }]}><Ionicons name="add" size={24} color={colors.primary} /></View>
              <View style={{ flex: 1 }}>
                <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>Create Service</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, fontFamily: 'Tamil003' }}>புதிய ஆராதனை</MixedText>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.border} />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.meetingOption, { borderBottomColor: colors.border }]} onPress={() => { setShowMeetingMenu(false); navigation.navigate('SavedServices'); }}>
              <View style={[styles.iconContainerSmall, { backgroundColor: 'rgba(255, 159, 10, 0.1)', marginRight: 15 }]}><Ionicons name="bookmark" size={24} color="#FF9F0A" /></View>
              <View style={{ flex: 1 }}>
                <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>Saved Services</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, fontFamily: 'Tamil003' }}>சேமிக்கப்பட்டவை</MixedText>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.border} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.meetingOption} onPress={() => { setShowMeetingMenu(false); navigation.navigate('JoinService'); }}>
              <View style={[styles.iconContainerSmall, { backgroundColor: 'rgba(48, 209, 88, 0.1)', marginRight: 15 }]}><Ionicons name="qr-code" size={24} color="#30D158" /></View>
              <View style={{ flex: 1 }}>
                <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>Join Service</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, fontFamily: 'Tamil003' }}>ஆராதனையில் இணைய</MixedText>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.border} />
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={sabbathSheetRendered} transparent animationType="none" onRequestClose={() => setShowSabbathOptions(false)}>
        <Animated.View style={[styles.modalOverlay, { opacity: sabbathBackdropAnim }]}>
          <Animated.View style={[styles.meetingSheet, { backgroundColor: colors.background, borderColor: colors.border, transform: [{ translateY: sabbathSlideAnim }], maxHeight: '85%' }]}>
            
            <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
              <View>
                <MixedText style={{ color: colors.text, fontSize: typography.h1.fontSize, fontWeight: 'bold' }}>Sabbath School</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontFamily: 'Tamil003', fontWeight: 'normal', marginTop: 2 }}>ஓய்வுநாள் பள்ளி</MixedText>
              </View>
              <TouchableOpacity onPress={() => setShowSabbathOptions(false)}>
                <Ionicons name="close-circle" size={32} color={colors.subtext} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: Platform.OS === 'ios' ? 30 : 20 }} showsVerticalScrollIndicator={false}>
              
              <MixedText style={[styles.sectionTitle, { color: colors.primary, marginTop: 15, marginBottom: 10, fontSize: typography.caption.fontSize }]}>IN-APP READER (OFFLINE)</MixedText>

              <TouchableOpacity
                style={[styles.sabbathPrimaryCard, { borderColor: colors.primary }]}
                activeOpacity={0.85}
                onPress={() => {
                  if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setShowSabbathOptions(false);
                  setTimeout(() => navigation.navigate('SabbathSchool'), 200);
                }}
              >
                <LinearGradient colors={['#004d66', '#0099cc']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.sabbathPrimaryGradient}>
                  <View style={styles.sabbathPrimaryTopRow}>
                    <View style={[styles.iconContainerSmall, { backgroundColor: 'rgba(255,255,255,0.15)' }]}>
                      <Ionicons name="today" size={22} color="#FFFFFF" />
                    </View>
                  </View>
                  <MixedText style={[styles.sabbathPrimaryTitle, { fontSize: typography.h2.fontSize }]} allowFontScaling={false}>Today's Sabbath School Lesson</MixedText>
                  <MixedText style={[styles.sabbathPrimaryTamil, { fontSize: typography.body.fontSize }]} allowFontScaling={false}>இன்றைய ஒய்வுநாள் பள்ளி பாடம்</MixedText>
                </LinearGradient>
              </TouchableOpacity>

              <MixedText style={[styles.sectionTitle, { color: colors.subtext, marginTop: 15, marginBottom: 10, fontSize: typography.caption.fontSize }]}>OTHER WEB SOURCES ( Internet Requied )</MixedText>

              <TouchableOpacity
                style={[styles.sabbathSmallCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                activeOpacity={0.8}
                onPress={() => openSabbathOption('https://www.fustero.es/index_tm.php', 'Tamil Sabbath School')}
              >
                <View style={[styles.iconContainerSmall, { backgroundColor: 'rgba(48, 209, 88, 0.1)', marginRight: 12 }]}>
                  <Ionicons name="globe-outline" size={20} color="#30D158" />
                </View>
                <View style={{ flex: 1 }}>
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }} allowFontScaling={false}>Tamil Sabbath School</MixedText>
                  <MixedText style={{ color: colors.subtext, fontFamily: 'Tamil003', fontSize: typography.subtext.fontSize, marginTop: 3, lineHeight: 16 }} allowFontScaling={false}>
                    ஒய்வுநாள் பள்ளி பாடம், ஊழிய அறிக்கை மற்றும் சிறுவர் ஒய்வுநாள் பள்ளி பாடம் ( PDF, PPT )
                  </MixedText>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.subtext} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.sabbathSmallCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                activeOpacity={0.8}
                onPress={() => openSabbathOption('https://sabbath-school.adventech.io/ta?group=%E0%AE%AA%E0%AF%86%E0%AE%B0%E0%AE%BF%E0%AE%AF%E0%AF%8B%E0%AE%B0%E0%AF%8D-%E0%AE%AA%E0%AE%BE%E0%AE%9F%E0%AE%99%E0%AF%8D%E0%AE%95%E0%AE%B3%E0%AF%8D', 'Official GC Sabbath School')}
              >
                <View style={[styles.iconContainerSmall, { backgroundColor: 'rgba(0, 122, 255, 0.1)', marginRight: 12 }]}>
                  <Ionicons name="globe-outline" size={20} color="#0A84FF" />
                </View>
                <View style={{ flex: 1 }}>
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }} allowFontScaling={false}>Official GC Website</MixedText>
                  <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, marginTop: 3, fontFamily: 'Tamil003', fontWeight: 'normal', lineHeight: 16 }} allowFontScaling={false}>
                    ஒய்வுநாள் பள்ளி பாடம் மட்டும்
                  </MixedText>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.subtext} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.sabbathSmallCard, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 0 }]}
                activeOpacity={0.8}
                onPress={() => openSabbathOption('https://onedrive.live.com/?id=964A92A9B81F49C6%21517682&cid=964A92A9B81F49C6&redeem=aHR0cHM6Ly8xZHJ2Lm1zL3UvcyFBc1pKSDdpcGtrcVduOHd5V29YUDNLUjgwSFF2bUE%5FZT1ZM0xsTUY', 'Backup Lessons')}
              >
                <View style={[styles.iconContainerSmall, { backgroundColor: 'rgba(255, 159, 10, 0.1)', marginRight: 12 }]}>
                  <Ionicons name="archive-outline" size={20} color="#FF9F0A" />
                </View>
                <View style={{ flex: 1 }}>
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }} allowFontScaling={false}>Backup</MixedText>
                  <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, marginTop: 3, fontFamily: 'Tamil003', fontWeight: 'normal' }} allowFontScaling={false}>
                    பழைய பாட தொகுப்புகள்
                  </MixedText>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.subtext} />
              </TouchableOpacity>

            </ScrollView>
          </Animated.View>
        </Animated.View>
      </Modal>

      <InAppBrowser
        visible={browserVisible}
        url={browserUrl}
        title={browserTitle}
        onClose={() => setBrowserVisible(false)}
      />

      <Modal visible={menuRendered} transparent animationType="none" statusBarTranslucent={true} onRequestClose={() => setIsMenuOpen(false)}>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <Animated.View style={[StyleSheet.absoluteFillObject, { backgroundColor: 'rgba(0,0,0,0.6)', opacity: menuFadeAnim }]}>
            <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setIsMenuOpen(false)} />
          </Animated.View>
          <Animated.View 
            renderToHardwareTextureAndroid={true}
            shouldRasterizeIOS={true}
            style={[styles.drawerMenu, { backgroundColor: colors.background, transform: [{ translateX: menuSlideAnim }] }]}
          >
            <SafeAreaView edges={['top']} style={{ flex: 1 }}>
              <View style={styles.drawerHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}><Image source={require('../../assets/logo-256.png')} style={{ width: 32, height: 32, marginRight: 10, borderRadius: 8 }} resizeMode="contain" /><View><MixedText style={{ fontSize: typography.h2.fontSize, fontWeight: 'bold', color: colors.text }}>Adventist Tamil Tool</MixedText><MixedText style={{ fontSize: typography.caption.fontSize, color: colors.subtext }}>Scripture, Song, Spirit</MixedText></View></View>
                <TouchableOpacity onPress={() => setIsMenuOpen(false)}><Ionicons name="close" size={28} color={colors.text} /></TouchableOpacity>
              </View>
              <ScrollView style={{ padding: 20 }}>
                {isAdmin && (
                  <>
                    <TouchableOpacity style={styles.drawerItem} onPress={() => navigateFromMenu('AdminPanel')}>
                      <Ionicons name="shield-checkmark" size={24} color={colors.primary} style={{ marginRight: 15 }} />
                      <MixedText style={{ color: colors.primary, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>Admin Panel</MixedText>
                    </TouchableOpacity>
                    <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 15 }} />
                  </>
                )}

                <TouchableOpacity style={styles.drawerItem} onPress={() => navigateFromMenu('About')}>
                  <Ionicons name="information-circle" size={24} color={colors.text} style={{ marginRight: 15 }} />
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize }}>About the App</MixedText>
                </TouchableOpacity>
                <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 15 }} />
                
                <TouchableOpacity style={styles.drawerItem} onPress={() => { setIsMenuOpen(false); Linking.openURL('https://attool.github.io/ATT-WEB/'); }}>
                  <Image source={require('../../assets/WWW.png')} style={{ width: 24, height: 24, marginRight: 15 }} resizeMode="contain" />
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize }}>Our Website</MixedText>
                </TouchableOpacity>
                
                <TouchableOpacity style={styles.drawerItem} onPress={() => { setIsMenuOpen(false); Linking.openURL('mailto:adventisttamiltool@gmail.com'); }}>
                  <Image source={require('../../assets/Gmail.png')} style={{ width: 24, height: 24, marginRight: 15 }} resizeMode="contain" />
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize }}>Contact Us</MixedText>
                </TouchableOpacity>
                
                <TouchableOpacity style={styles.drawerItem} onPress={() => { setIsMenuOpen(false); Linking.openURL('https://whatsapp.com/channel/0029Vb6Pu8FLI8YfM5H49e0p'); }}>
                  <Image source={require('../../assets/whatsapp.png')} style={{ width: 36, height: 36, marginRight: 15 }} resizeMode="contain" />
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize }}>WhatsApp Channel</MixedText>
                </TouchableOpacity>

                <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 15 }} />
                
                <TouchableOpacity style={styles.drawerItem} onPress={() => { setIsMenuOpen(false); Linking.openURL('https://sdahymn.app/'); }}>
                  <Image source={require('../../assets/sdahymn.png')} style={{ width: 24, height: 24, marginRight: 15 }} resizeMode="contain" />
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize }}>SDA Hymn</MixedText>
                </TouchableOpacity>
              </ScrollView>

              <View style={{
                paddingHorizontal: 20,
                paddingVertical: 18,
                borderTopWidth: 1,
                borderTopColor: colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: isDark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.015)',
              }}>

                {/* NOTIFICATIONS BUTTON */}
                <TouchableOpacity
                  activeOpacity={0.78}
                  onPress={() => { setIsMenuOpen(false); setShowAllUpdates(true); }}
                  style={{
                    flex: 1,
                    marginRight: 9,
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingVertical: 6,
                  }}
                >
                  <View
                    style={{
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <View style={{
                      width: 32,
                      height: 32,
                      borderRadius: 10,
                      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: 4,
                    }}>
                      <Ionicons name="notifications-outline" size={18} color={colors.primary} />
                    </View>
                    <MixedText style={{
                      color: colors.text,
                      fontSize: 10,
                      fontWeight: 'bold',
                      letterSpacing: 0.5,
                    }}>UPDATES</MixedText>
                  </View>
                </TouchableOpacity>

                {/* THEME BUTTON */}
                <TouchableOpacity
                  activeOpacity={0.78}
                  onPress={toggleTheme}
                  style={{
                    flex: 1,
                    marginRight: 9,
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingVertical: 6,
                  }}
                >
                  <View
                    style={{
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <View style={{
                      width: 32,
                      height: 32,
                      borderRadius: 10,
                      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: 4,
                    }}>
                      <Ionicons
                        name={isDark ? 'sunny-outline' : 'moon-outline'}
                        size={18}
                        color={colors.primary}
                      />
                    </View>
                    <MixedText style={{
                      color: colors.text,
                      fontSize: 10,
                      fontWeight: 'bold',
                      letterSpacing: 0.5,
                    }}>{isDark ? 'LIGHT MODE' : 'DARK MODE'}</MixedText>
                  </View>
                </TouchableOpacity>

                {/* SHARE BUTTON */}
                {Platform.OS === 'android' && (
                  <TouchableOpacity
                    activeOpacity={0.78}
                    onPress={handleShareApp}
                    style={{
                      flex: 1,
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingVertical: 6,
                    }}
                  >
                    <View
                      style={{
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <View style={{
                        width: 32,
                        height: 32,
                        borderRadius: 10,
                        backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 4,
                      }}>
                        <Ionicons name="share-social-outline" size={18} color={colors.primary} />
                      </View>
                      <MixedText style={{
                        color: colors.text,
                        fontSize: 10,
                        fontWeight: 'bold',
                        letterSpacing: 0.5,
                      }}>SHARE</MixedText>
                    </View>
                  </TouchableOpacity>
                )}
              </View>
            </SafeAreaView>
          </Animated.View>
        </View>
      </Modal>

      <Modal visible={isChecking || showOnboarding || showUpgradePrompt} animationType="none" statusBarTranslucent={true} onRequestClose={() => {}}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'bottom']}>
          {(showOnboarding || showUpgradePrompt) && (
            <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1 }}>
              <ScrollView contentContainerStyle={styles.onboardingContainer} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.onboardingHeader}>
                <Animated.View
                  style={{
                    width: 140,
                    height: 140,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 15,
                    opacity: onboardIconAnim,
                    transform: [{ scale: Animated.multiply(onboardIconAnim.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }), pulseAnim) }],
                  }}
                >
                  <Svg width={140} height={140} style={{ position: 'absolute' }}>
                    <Defs>
                      <RadialGradient id="onboardGlow" cx="50%" cy="50%" r="50%">
                        <Stop offset="0%" stopColor={colors.primary} stopOpacity="0.35" />
                        <Stop offset="60%" stopColor={colors.primary} stopOpacity="0.12" />
                        <Stop offset="100%" stopColor={colors.primary} stopOpacity="0" />
                      </RadialGradient>
                    </Defs>
                    <Circle cx="50%" cy="50%" r="50%" fill="url(#onboardGlow)" />
                  </Svg>
                  <View style={[styles.iconContainerBig, { backgroundColor: 'transparent', marginBottom: 0 }]}>
                    <Image source={require('../../assets/icon.png')} style={{ width: 100, height: 100, borderRadius: 25 }} resizeMode="cover" />
                  </View>
                </Animated.View>

                <Animated.View
                  style={{
                    alignItems: 'center',
                    opacity: onboardTitleAnim,
                    transform: [{ translateY: onboardTitleAnim.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
                  }}
                >
                  <MixedText style={[styles.welcomeText, { color: colors.text, fontSize: typography.h2.fontSize }]}>
                    {showUpgradePrompt ? `Welcome back, ${userName}` : 'Welcome to'}
                  </MixedText>
                  <MixedText style={[styles.appNameText, { color: colors.primary, fontSize: typography.h1.fontSize + 8 }]}>Adventist Tamil Tool</MixedText>
                  <MixedText style={[styles.onboardingSub, { color: colors.subtext, fontSize: typography.body.fontSize }]}>
                    {showUpgradePrompt
                      ? 'Sign in with Google to safely back up and sync your favorites, highlights, and notes — or continue as guest.'
                      : 'Developed by Pr. Kedwik S Majith for Tamil Seventh-Day Adventist community'}
                  </MixedText>
                </Animated.View>
              </View>

              <Animated.View
                style={[
                  styles.onboardingForm,
                  {
                    opacity: onboardFormAnim,
                    transform: [{ translateY: onboardFormAnim.interpolate({ inputRange: [0, 1], outputRange: [22, 0] }) }],
                  },
                ]}
              >
                <TouchableOpacity
                  onPress={handleGoogleOnboarding}
                  disabled={isSigningIn}
                  activeOpacity={0.85}
                  style={[styles.googleOnboardBtn, { backgroundColor: '#FFFFFF', borderColor: colors.border }]}
                >
                  {isSigningIn ? (
                    <ActivityIndicator size="small" color="#1F2937" />
                  ) : (
                    <>
                      <Ionicons name="logo-google" size={20} color="#DB4437" />
                      <MixedText style={{ color: '#111827', fontWeight: 'bold', fontSize: typography.body.fontSize, marginLeft: 10 }}>
                        Continue with Google (Sync Favorites)
                      </MixedText>
                    </>
                  )}
                </TouchableOpacity>

                <View style={styles.orRow}>
                  <View style={[styles.orLine, { backgroundColor: colors.border }]} />
                  <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginHorizontal: 10 }}>
                    OR CONTINUE AS GUEST
                  </MixedText>
                  <View style={[styles.orLine, { backgroundColor: colors.border }]} />
                </View>

                {showOnboarding ? (
                  <>
                    <MixedText style={[styles.inputLabel, { color: colors.primary, fontSize: typography.body.fontSize, fontWeight: 'bold' }]}>Enter Your Name (Guest Mode)</MixedText>
                    <Animated.View
                      style={[
                        styles.inputWrapper,
                        {
                          backgroundColor: colors.card,
                          borderColor: nameInputGlow.interpolate({ inputRange: [0, 1], outputRange: [colors.border, colors.primary] }),
                          borderWidth: nameInputGlow.interpolate({ inputRange: [0, 1], outputRange: [1.5, 2] }),
                        },
                      ]}
                    >
                      <Ionicons name="person" size={20} color={nameInputFocused ? colors.primary : colors.subtext} style={{ marginRight: 10 }} />
                      <TextInput
                        style={[styles.inputField, { color: colors.text, fontSize: typography.body.fontSize, fontFamily: getInputFontFamily(resolvedFonts) }]}
                        placeholder="Type Here (e.g. David / தாவீது)"
                        placeholderTextColor={colors.subtext}
                        value={tempName}
                        onChangeText={setTempName}
                        autoCorrect={false}
                        onFocus={() => setNameInputFocused(true)}
                        onBlur={() => setNameInputFocused(false)}
                        returnKeyType="done"
                        onSubmitEditing={saveUserData}
                        blurOnSubmit={true}
                      />
                      <TouchableOpacity
                        style={[styles.inlineSubmitBtn, { backgroundColor: tempName.trim() ? colors.primary : colors.border, opacity: tempName.trim() ? 1 : 0.5 }]}
                        onPress={saveUserData}
                        disabled={!tempName.trim()}
                      >
                        <Ionicons name="arrow-forward" size={16} color={isDark ? "#000" : "#FFF"} />
                      </TouchableOpacity>
                    </Animated.View>

                    <MixedText style={[styles.inputLabel, { color: colors.subtext, marginTop: 15, fontSize: typography.body.fontSize }]}>Your Country</MixedText>
                    <TouchableOpacity style={[styles.input, styles.countrySelector, { borderColor: colors.border, backgroundColor: colors.card }]} onPress={() => setShowCountryPicker(true)}>
                      <MixedText style={{ fontSize: typography.title.fontSize, color: colors.text }}>{tempCountry.flag}  {tempCountry.name}</MixedText>
                      <Ionicons name="chevron-down" size={20} color={colors.subtext} />
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    onPress={handleUpgradeContinueGuest}
                    disabled={isSigningIn}
                    activeOpacity={0.85}
                    style={[styles.guestChoiceBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                  >
                    <Ionicons name="person-outline" size={20} color={colors.text} style={{ marginRight: 10 }} />
                    <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.body.fontSize }}>
                      Continue as Guest
                    </MixedText>
                  </TouchableOpacity>
                )}
              </Animated.View>

              <View style={{ flex: 1 }} />

              {showOnboarding && (
                <Animated.View
                  style={{
                    opacity: onboardButtonAnim,
                    transform: [{ translateY: onboardButtonAnim.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
                  }}
                >
                  <TouchableOpacity style={[styles.saveBtn, { opacity: tempName.trim() ? 1 : 0.5 }]} onPress={saveUserData} disabled={!tempName.trim()}>
                    <View colors={[colors.card, colors.card]} style={styles.gradientBtn} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                      <MixedText style={[styles.saveBtnText, { color: isDark ? '#000' : '#FFF', fontSize: typography.body.fontSize }]}>Let's Begin</MixedText>
                      <Ionicons name="arrow-forward" size={20} color={isDark ? '#000' : '#FFF'} style={{ marginLeft: 10 }} />
                    </View>
                  </TouchableOpacity>
                </Animated.View>
              )}
              </ScrollView>
            </KeyboardAvoidingView>
          )}

          <Modal visible={showCountryPicker} animationType="slide" transparent={true} onRequestClose={() => setShowCountryPicker(false)}>
            <View style={styles.modalOverlay}>
              <View style={[styles.countrySheet, { backgroundColor: colors.background, borderColor: colors.border }]}>
                <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}><MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>Select Country</MixedText><TouchableOpacity onPress={() => setShowCountryPicker(false)}><Ionicons name="close-circle" size={28} color={colors.subtext} /></TouchableOpacity></View>
                <FlatList data={COUNTRIES} keyExtractor={(item) => item.name} renderItem={({ item }) => (
                  <TouchableOpacity style={[styles.countryItem, { borderBottomColor: colors.border }]} onPress={() => { setTempCountry(item); setShowCountryPicker(false); if (hapticsEnabled) Haptics.selectionAsync(); }}>
                    <MixedText style={{ fontSize: typography.title.fontSize, marginRight: 15 }}>{item.flag}</MixedText>
                    <MixedText style={{ fontSize: typography.title.fontSize, color: colors.text, fontWeight: item.name === tempCountry.name ? 'bold' : 'normal' }}>{item.name}</MixedText>
                    {item.name === tempCountry.name && <Ionicons name="checkmark" size={20} color={colors.primary} style={{ marginLeft: 'auto' }} />}
                  </TouchableOpacity>
                )} />
              </View>
            </View>
          </Modal>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 15 },
  greeting: { fontWeight: '600', marginBottom: 2 },
  title: { fontWeight: '900', letterSpacing: 0.5 },
  scrollContent: { padding: 15, paddingBottom: 120 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  card: { width: (width - 45) / 2, paddingVertical: 18, paddingHorizontal: 6, borderRadius: 24, borderWidth: 1, marginBottom: 15, alignItems: 'center' },
  iconContainer: { width: 56, height: 56, borderRadius: 28, justifyContent: 'center', alignItems: 'center', marginBottom: 12 },
  iconContainerSmall: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
  cardTitle: { fontWeight: 'bold', marginBottom: 3, textAlign: 'center', includeFontPadding: false },
  cardSub: { fontWeight: 'normal', textAlign: 'center', marginTop: 0, includeFontPadding: false },
  langToggleBtn: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, justifyContent: 'center', alignItems: 'center' },
  updateItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1 },
  updateBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  updateAlertBox: { width: '85%', padding: 25, borderRadius: 24, borderWidth: 1 },
  modalBtn: { width: '47%', paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  mannaCard: { paddingVertical: 18, paddingHorizontal: 20, borderRadius: 20, borderWidth: 1, flexDirection: 'column', justifyContent: 'center' },
  drawerMenu: { width: width * 0.75, height: '100%', shadowColor: '#000', shadowOffset: { width: -5, height: 0 }, shadowOpacity: 0.3, shadowRadius: 5, elevation: 10 },
  drawerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: '#333' },
  drawerItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 15 },
  onboardingContainer: { flexGrow: 1, padding: 26, justifyContent: 'space-between' },
  onboardingHeader: { alignItems: 'center', marginTop: 16 },
  iconContainerBig: { width: 100, height: 100, borderRadius: 50, justifyContent: 'center', alignItems: 'center', marginBottom: 30 },
  welcomeText: { fontWeight: '600', marginBottom: 5 },
  appNameText: { fontWeight: '900', textAlign: 'center', marginBottom: 15 },
  onboardingSub: { textAlign: 'center' },
  onboardingForm: { marginTop: 20 },
  inputLabel: { fontSize: 14, fontWeight: 'bold', marginBottom: 8, marginLeft: 5 },
  input: { borderWidth: 1, borderRadius: 15, padding: 18, fontSize: 16 },
  inputWrapper: { flexDirection: 'row', alignItems: 'center', borderRadius: 15, paddingHorizontal: 15, paddingVertical: Platform.OS === 'ios' ? 6 : 2, marginBottom: 4 },
  inputField: { flex: 1, paddingVertical: 12 },
  inlineSubmitBtn: { width: 32, height: 32, borderRadius: 16, justifyContent: 'center', alignItems: 'center', marginLeft: 8 },
  countrySelector: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  saveBtn: { borderRadius: 15, overflow: 'hidden', marginBottom: 20 },
  gradientBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 18 },
  saveBtnText: { color: '#000', fontSize: 18, fontWeight: 'bold' },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.7)' },
  countrySheet: { width: '100%', height: '70%', borderTopLeftRadius: 30, borderTopRightRadius: 30, borderWidth: 1, paddingBottom: 30 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1 },
  countryItem: { flexDirection: 'row', alignItems: 'center', padding: 18, borderBottomWidth: 1, paddingHorizontal: 20 },
  fabWrapper: { position: 'absolute', bottom: 30, right: 25, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.7, shadowRadius: 15, elevation: 10, zIndex: 50, alignItems: 'center', justifyContent: 'center' },
  fab: { justifyContent: 'center', alignItems: 'center' },
  fabGlowSvg: { position: 'absolute' },
  meetingSheet: { width: '100%', borderTopLeftRadius: 30, borderTopRightRadius: 30, borderWidth: 1, paddingBottom: 30 },
  meetingOption: { flexDirection: 'row', alignItems: 'center', padding: 20, borderBottomWidth: 1 },


  sabbathPrimaryCard: { borderRadius: 20, borderWidth: 1.5, marginBottom: 14, overflow: 'hidden', elevation: 6, shadowColor: '#30D158', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8 },
  sabbathPrimaryGradient: { padding: 18 },
  sabbathPrimaryTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  sabbathPrimaryTitle: { color: '#FFFFFF', fontWeight: 'bold', includeFontPadding: false },
  sabbathPrimaryTamil: { color: 'rgba(255,255,255,0.85)', fontFamily: 'Tamil003', fontWeight: 'normal', marginTop: 2, includeFontPadding: false },
  sectionTitle: { fontWeight: 'bold', letterSpacing: 1 },

  sabbathSmallCard: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 16, borderWidth: 1, marginBottom: 12 },
  googleOnboardBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 15, borderRadius: 15, borderWidth: 1, marginBottom: 14 },
  guestChoiceBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 15, borderRadius: 15, borderWidth: 1 },
  orRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  orLine: { flex: 1, height: 1 },
});
