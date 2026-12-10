import MixedText from '../components/MixedText';
import { useState, useEffect } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Image,
  Alert,
  Switch,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as ImagePicker from 'expo-image-picker';
import { ref, onValue, set, push, remove, get } from 'firebase/database';
import { useNavigation } from '@react-navigation/native';
import { db } from '../../firebaseSetup';
import { useSettings } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import {
  detectVideoPlatform,
  getInstantThumbnailFromUrl,
  fetchVideoMetadata,
} from '../utils/videoLinkHelper';
import {
  HOME_ORDER_ZOOM_FIRST,
  HOME_ORDER_VIDEOS_FIRST,
  isHomeLayoutEntry,
  saveHomeOrder,
  subscribeHomeOrder,
} from '../utils/homeLayoutHelper';

const TARGET_SCREENS = [
  { label: 'Today\'s Manna', value: 'TodaysManna' },
  { label: 'Sabbath School', value: 'SabbathSchool' },
  { label: 'Monthly Magazine', value: 'Magazine' },
  { label: 'Bible', value: 'Bible' },
  { label: 'Songs', value: 'Songs' },
  { label: 'Study', value: 'Study' },
  { label: 'Books', value: 'Books' },
];

const HOME_SECTION_META = {
  zoom: {
    key: 'zoom',
    label: 'Zoom Meetings',
    tamil: 'Zoom கூட்டங்கள்',
    icon: 'videocam',
  },
  videos: {
    key: 'videos',
    label: 'Watch Videos',
    tamil: 'வீடியோக்கள்',
    icon: 'logo-youtube',
  },
};

function extractZoomDetailsFromUrl(url) {
  const cleanUrl = String(url || '').trim();
  const idMatch = cleanUrl.match(/\/j\/(\d+)/);
  const pwdMatch = cleanUrl.match(/[?&]pwd=([^&#]+)/);
  return {
    zoomId: idMatch?.[1] || '',
    passcode: pwdMatch?.[1] || '',
  };
}

function formatDateTimeShort(ms) {
  if (!ms) return '';
  try {
    return new Date(Number(ms)).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch (e) {
    return '';
  }
}

async function sendExpoPushToAllUsers(title, body, data = {}) {
  try {
    const snap = await get(ref(db, 'pushTokens'));
    if (!snap.exists()) return { sent: 0 };
    const entries = Object.values(snap.val() || {});
    const tokens = Array.from(
      new Set(entries.map((item) => item?.token).filter((t) => typeof t === 'string' && t.startsWith('ExponentPushToken')))
    );
    if (tokens.length === 0) return { sent: 0 };

    let sentCount = 0;
    for (let i = 0; i < tokens.length; i += 90) {
      const chunk = tokens.slice(i, i + 90).map((to) => ({
        to,
        sound: 'default',
        title,
        body,
        data,
      }));
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(chunk),
      });
      if (res.ok) sentCount += chunk.length;
    }
    return { sent: sentCount };
  } catch (e) {
    console.warn('Expo push dispatch error:', e);
    return { sent: 0, error: e };
  }
}

async function uploadPosterToImgBB(base64Image, apiKey, endTimeMs) {
  const secondsUntilEnd = Math.floor((Number(endTimeMs) - Date.now()) / 1000);
  // ImgBB accepts expiration between 60 seconds and 15552000 seconds (180 days)
  const expiration = Math.max(60, Math.min(15552000, secondsUntilEnd));

  const body = new URLSearchParams();
  body.append('key', apiKey.trim());
  body.append('image', base64Image);
  body.append('expiration', String(expiration));

  const response = await fetch('https://api.imgbb.com/1/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const json = await response.json();
  if (!response.ok || !json?.success || !json?.data?.url) {
    throw new Error(json?.error?.message || 'ImgBB upload failed. Please check your ImgBB API Key.');
  }
  return {
    url: json.data.display_url || json.data.url,
    deleteUrl: json.data.delete_url || '',
  };
}

export default function AdminPanelScreen() {
  const navigation = useNavigation();
  const { colors, isDark, typography } = useSettings();
  const { isAdmin, userEmail } = useAuth();

  const [activeTab, setActiveTab] = useState('meetings'); // 'meetings' | 'videos' | 'notifications'
  const [homeOrder, setHomeOrder] = useState(HOME_ORDER_ZOOM_FIRST);
  const [savingHomeOrder, setSavingHomeOrder] = useState(false);
  const [imgbbKey, setImgbbKey] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [tempKeyInput, setTempKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  const [meetings, setMeetings] = useState([]);
  const [videosList, setVideosList] = useState([]);
  const [notificationsList, setNotificationsList] = useState([]);

  // Meeting Form Modal State
  const [showMeetingModal, setShowMeetingModal] = useState(false);
  const [editingMeetingId, setEditingMeetingId] = useState(null);
  const [mTitle, setMTitle] = useState('');
  const [mDetails, setMDetails] = useState('');
  const [mZoomLink, setMZoomLink] = useState('');
  const [mZoomId, setMZoomId] = useState('');
  const [mPasscode, setMPasscode] = useState('');
  const [mStartDate, setMStartDate] = useState(new Date(Date.now() + 60 * 60 * 1000));
  const [mEndDate, setMEndDate] = useState(new Date(Date.now() + 3 * 60 * 60 * 1000));
  const [mPosterPreview, setMPosterPreview] = useState('');
  const [mPosterBase64, setMPosterBase64] = useState('');
  const [mSendPush, setMSendPush] = useState(true);
  const [savingMeeting, setSavingMeeting] = useState(false);
  const [pickerState, setPickerState] = useState(null); // { target: 'start' | 'end', mode: 'date' | 'time' }

  // Video Form Modal State
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [editingVideoId, setEditingVideoId] = useState(null);
  const [vLink, setVLink] = useState('');
  const [vTitle, setVTitle] = useState('');
  const [vCreator, setVCreator] = useState('');
  const [vMediaType, setVMediaType] = useState('video'); // 'video' | 'playlist'
  const [vThumbUrl, setVThumbUrl] = useState('');
  const [vEndDate, setVEndDate] = useState(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
  const [vSendPush, setVSendPush] = useState(true);
  const [fetchingVideoMeta, setFetchingVideoMeta] = useState(false);
  const [savingVideo, setSavingVideo] = useState(false);

  // Notification Form Modal State
  const [showNotifModal, setShowNotifModal] = useState(false);
  const [editingNotifId, setEditingNotifId] = useState(null);
  const [nTitleEn, setNTitleEn] = useState('');
  const [nTitleTa, setNTitleTa] = useState('');
  const [nDescEn, setNDescEn] = useState('');
  const [nDescTa, setNDescTa] = useState('');
  const [nActionType, setNActionType] = useState('info'); // 'info' | 'navigate' | 'store_update'
  const [nTargetScreen, setNTargetScreen] = useState('TodaysManna');
  const [nButtonEn, setNButtonEn] = useState('Open');
  const [nButtonTa, setNButtonTa] = useState('திறக்க');
  const [nVersionReq, setNVersionReq] = useState('');
  const [nIsForced, setNIsForced] = useState(false);
  const [nSendPush, setNSendPush] = useState(true);
  const [savingNotif, setSavingNotif] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;

    const keyRef = ref(db, 'adminConfig/imgbbApiKey');
    const unsubKey = onValue(keyRef, (snap) => {
      const val = snap.exists() ? String(snap.val() || '') : '';
      setImgbbKey(val);
      setTempKeyInput(val);
    });

    const unsubHomeOrder = subscribeHomeOrder(setHomeOrder, (error) => {
      console.warn('Home section order fetch error:', error);
    });

    const meetingsRef = ref(db, 'zoomMeetings');
    const unsubMeetings = onValue(meetingsRef, (snap) => {
      const val = snap.exists() ? snap.val() : {};
      const now = Date.now();
      const active = [];
      Object.entries(val || {}).forEach(([id, item]) => {
        if (!item) return;
        if (isHomeLayoutEntry(id, item)) return;
        if (Number(item.endTime) <= now) {
          // Auto-cleanup expired meeting from Firebase RTDB
          remove(ref(db, `zoomMeetings/${id}`)).catch(() => {});
        } else {
          active.push({ id, ...item });
        }
      });
      active.sort((a, b) => Number(a.startTime || 0) - Number(b.startTime || 0));
      setMeetings(active);
    });

    const notifsRef = ref(db, 'appNotifications');
    const unsubNotifs = onValue(notifsRef, (snap) => {
      const val = snap.exists() ? snap.val() : {};
      const list = Object.entries(val || {})
        .map(([id, item]) => ({ id, ...(item || {}) }))
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      setNotificationsList(list);
    });

    const videosRef = ref(db, 'socialVideos');
    const unsubVideos = onValue(videosRef, (snap) => {
      const val = snap.exists() ? snap.val() : {};
      const now = Date.now();
      const active = [];
      Object.entries(val || {}).forEach(([id, item]) => {
        if (!item) return;
        if (Number(item.endTime) <= now) {
          remove(ref(db, `socialVideos/${id}`)).catch(() => {});
        } else {
          active.push({ id, ...item });
        }
      });
      active.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      setVideosList(active);
    });

    return () => {
      unsubKey();
      unsubHomeOrder();
      unsubMeetings();
      unsubVideos();
      unsubNotifs();
    };
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center', padding: 24 }]}>
        <Ionicons name="lock-closed" size={48} color={colors.subtext} />
        <MixedText style={{ color: colors.text, fontSize: typography.h2.fontSize, fontWeight: 'bold', marginTop: 12 }}>
          Admin Access Only
        </MixedText>
        <MixedText style={{ color: colors.subtext, textAlign: 'center', marginTop: 6 }}>
          Please sign in with an authorized Admin Google account.
        </MixedText>
        <TouchableOpacity onPress={() => navigation.goBack()} style={[styles.primaryBtn, { backgroundColor: colors.primary, marginTop: 20 }]}>
          <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold' }}>Go Back</MixedText>
        </TouchableOpacity>
      </View>
    );
  }

  const handleSaveImgbbKey = async () => {
    const clean = tempKeyInput.trim();
    if (!clean) {
      Alert.alert('Required', 'Please paste your ImgBB API Key.');
      return;
    }
    setSavingKey(true);
    try {
      await set(ref(db, 'adminConfig/imgbbApiKey'), clean);
      setEditingKey(false);
      Alert.alert('Saved', 'ImgBB API Key saved securely for all 3 admins.');
    } catch (e) {
      Alert.alert('Error', e?.message || 'Could not save ImgBB key. Check Firebase Rules.');
    } finally {
      setSavingKey(false);
    }
  };

  const handleMoveHomeSection = async (index, direction) => {
    if (savingHomeOrder) return;
    const target = index + direction;
    if (target < 0 || target > 1) return;

    const current =
      homeOrder === HOME_ORDER_VIDEOS_FIRST
        ? [HOME_SECTION_META.videos, HOME_SECTION_META.zoom]
        : [HOME_SECTION_META.zoom, HOME_SECTION_META.videos];
    const next = [...current];
    [next[index], next[target]] = [next[target], next[index]];

    const nextOrder =
      next[0].key === 'zoom' ? HOME_ORDER_ZOOM_FIRST : HOME_ORDER_VIDEOS_FIRST;
    if (nextOrder === homeOrder) return;

    const previousOrder = homeOrder;
    setSavingHomeOrder(true);
    setHomeOrder(nextOrder);
    try {
      await saveHomeOrder(nextOrder);
    } catch (e) {
      setHomeOrder(previousOrder);
      Alert.alert(
        'Could Not Save Order',
        e?.message || 'Please check your internet connection and Firebase permissions.'
      );
    } finally {
      setSavingHomeOrder(false);
    }
  };

  const openNewMeetingModal = () => {
    setEditingMeetingId(null);
    setMTitle('');
    setMDetails('');
    setMZoomLink('');
    setMZoomId('');
    setMPasscode('');
    setMStartDate(new Date(Date.now() + 60 * 60 * 1000));
    setMEndDate(new Date(Date.now() + 3 * 60 * 60 * 1000));
    setMPosterPreview('');
    setMPosterBase64('');
    setMSendPush(true);
    setShowMeetingModal(true);
  };

  const openEditMeetingModal = (item, duplicate = false) => {
    setEditingMeetingId(duplicate ? null : item.id);
    setMTitle(item.title || '');
    setMDetails(item.details || '');
    setMZoomLink(item.zoomLink || '');
    setMZoomId(item.zoomId || '');
    setMPasscode(item.passcode || '');
    setMStartDate(new Date(Number(item.startTime) || Date.now() + 3600000));
    setMEndDate(new Date(Number(item.endTime) || Date.now() + 10800000));
    setMPosterPreview(duplicate ? '' : (item.posterUrl || ''));
    setMPosterBase64('');
    setMSendPush(duplicate);
    setShowMeetingModal(true);
  };

  const handlePickPoster = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission Needed', 'Please allow photo library access to pick a poster.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.85,
        base64: true,
      });
      if (!res.canceled && res.assets?.[0]) {
        const asset = res.assets[0];
        setMPosterPreview(asset.uri);
        setMPosterBase64(asset.base64 || '');
      }
    } catch (e) {
      Alert.alert('Error', 'Could not open gallery.');
    }
  };

  const handleZoomLinkChange = (text) => {
    setMZoomLink(text);
    const parsed = extractZoomDetailsFromUrl(text);
    if (parsed.zoomId && !mZoomId) setMZoomId(parsed.zoomId);
    if (parsed.passcode && !mPasscode) setMPasscode(parsed.passcode);
  };

  const handleDateChange = (event, selectedDate) => {
    if (Platform.OS === 'android') setPickerState(null);
    if (!selectedDate || !pickerState) return;

    if (pickerState.target === 'start') {
      const updated = new Date(mStartDate);
      if (pickerState.mode === 'date') {
        updated.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
      } else {
        updated.setHours(selectedDate.getHours(), selectedDate.getMinutes(), 0, 0);
      }
      setMStartDate(updated);
      if (mEndDate <= updated) {
        setMEndDate(new Date(updated.getTime() + 2 * 60 * 60 * 1000));
      }
    } else if (pickerState.target === 'videoEnd') {
      const updated = new Date(vEndDate);
      if (pickerState.mode === 'date') {
        updated.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
      } else {
        updated.setHours(selectedDate.getHours(), selectedDate.getMinutes(), 0, 0);
      }
      setVEndDate(updated);
    } else {
      const updated = new Date(mEndDate);
      if (pickerState.mode === 'date') {
        updated.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
      } else {
        updated.setHours(selectedDate.getHours(), selectedDate.getMinutes(), 0, 0);
      }
      setMEndDate(updated);
    }
  };

  const handleSaveMeeting = async () => {
    if (!mTitle.trim()) {
      Alert.alert('Required', 'Please enter a meeting title.');
      return;
    }
    if (!mZoomLink.trim() && !mZoomId.trim()) {
      Alert.alert('Required', 'Please enter a Zoom Link or Zoom ID.');
      return;
    }
    const startMs = mStartDate.getTime();
    const endMs = mEndDate.getTime();
    if (endMs <= Date.now()) {
      Alert.alert('Invalid End Time', 'End time must be in the future.');
      return;
    }
    if (endMs <= startMs) {
      Alert.alert('Invalid Time', 'End time must be after Start time.');
      return;
    }

    setSavingMeeting(true);
    try {
      let posterUrl = mPosterPreview.startsWith('http') ? mPosterPreview : '';
      let deleteUrl = '';

      if (mPosterBase64) {
        if (!imgbbKey.trim()) {
          throw new Error('Please set your ImgBB API Key at the top of the Admin Panel before uploading a poster.');
        }
        const uploaded = await uploadPosterToImgBB(mPosterBase64, imgbbKey, endMs);
        posterUrl = uploaded.url;
        deleteUrl = uploaded.deleteUrl;
      }

      const targetRef = editingMeetingId
        ? ref(db, `zoomMeetings/${editingMeetingId}`)
        : push(ref(db, 'zoomMeetings'));

      const payload = {
        title: mTitle.trim(),
        details: mDetails.trim(),
        zoomLink: mZoomLink.trim(),
        zoomId: mZoomId.trim(),
        passcode: mPasscode.trim(),
        startTime: startMs,
        endTime: endMs,
        posterUrl,
        ...(deleteUrl ? { imgbbDeleteUrl: deleteUrl } : {}),
        updatedBy: userEmail,
        updatedAt: Date.now(),
      };

      await set(targetRef, payload);

      if (mSendPush) {
        await sendExpoPushToAllUsers(
          `📢 ${payload.title}`,
          `${formatDateTimeShort(startMs)}${payload.details ? ' • ' + payload.details : ''}`,
          { screen: 'Home', type: 'zoom_meeting' }
        );
      }

      setShowMeetingModal(false);
      Alert.alert('Published!', 'Zoom meeting is now live for all users.');
    } catch (e) {
      Alert.alert('Publish Failed', e?.message || 'Could not save meeting.');
    } finally {
      setSavingMeeting(false);
    }
  };

  const handleDeleteMeeting = (item) => {
    Alert.alert('Delete Meeting', `Remove "${item.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await remove(ref(db, `zoomMeetings/${item.id}`));
          } catch (e) {
            Alert.alert('Error', 'Could not delete meeting.');
          }
        },
      },
    ]);
  };

  const openNewNotifModal = () => {
    setEditingNotifId(null);
    setNTitleEn('');
    setNTitleTa('');
    setNDescEn('');
    setNDescTa('');
    setNActionType('info');
    setNTargetScreen('TodaysManna');
    setNButtonEn('Open');
    setNButtonTa('திறக்க');
    setNVersionReq('');
    setNIsForced(false);
    setNSendPush(true);
    setShowNotifModal(true);
  };

  const openEditNotifModal = (item) => {
    setEditingNotifId(item.id);
    setNTitleEn(item.titleEn || '');
    setNTitleTa(item.titleTa || '');
    setNDescEn(item.descEn || '');
    setNDescTa(item.descTa || '');
    setNActionType(item.actionType || 'info');
    setNTargetScreen(item.targetScreen || 'TodaysManna');
    setNButtonEn(item.buttonTextEn || 'Open');
    setNButtonTa(item.buttonTextTa || 'திறக்க');
    setNVersionReq(item.versionRequired || '');
    setNIsForced(Boolean(item.isForced));
    setNSendPush(false);
    setShowNotifModal(true);
  };

  const handleSaveNotif = async () => {
    if (!nTitleEn.trim() && !nTitleTa.trim()) {
      Alert.alert('Required', 'Please enter a title in English or Tamil.');
      return;
    }

    setSavingNotif(true);
    try {
      const targetRef = editingNotifId
        ? ref(db, `appNotifications/${editingNotifId}`)
        : push(ref(db, 'appNotifications'));

      const payload = {
        id: editingNotifId || targetRef.key,
        titleEn: nTitleEn.trim() || nTitleTa.trim(),
        titleTa: nTitleTa.trim() || nTitleEn.trim(),
        descEn: nDescEn.trim() || nDescTa.trim(),
        descTa: nDescTa.trim() || nDescEn.trim(),
        actionType: nActionType,
        targetScreen: nActionType === 'navigate' ? nTargetScreen : '',
        buttonTextEn: nActionType === 'info' ? '' : (nButtonEn.trim() || (nActionType === 'store_update' ? 'Update' : 'Open')),
        buttonTextTa: nActionType === 'info' ? '' : (nButtonTa.trim() || (nActionType === 'store_update' ? 'புதுப்பிக்க' : 'திறக்க')),
        versionRequired: nActionType === 'store_update' ? nVersionReq.trim() : '',
        isForced: nActionType === 'store_update' ? nIsForced : false,
        createdAt: Date.now(),
        updatedBy: userEmail,
      };

      await set(targetRef, payload);

      if (nSendPush) {
        await sendExpoPushToAllUsers(
          payload.titleEn || payload.titleTa,
          payload.descTa || payload.descEn || 'Tap to view update in Adventist Tamil Tool.',
          { screen: 'Updates', type: 'app_notification' }
        );
      }

      setShowNotifModal(false);
      Alert.alert('Published!', 'Notification updated for all app users.');
    } catch (e) {
      Alert.alert('Error', e?.message || 'Could not save notification.');
    } finally {
      setSavingNotif(false);
    }
  };

  const handleDeleteNotif = (item) => {
    Alert.alert('Delete Notification', 'Delete this notification?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await remove(ref(db, `appNotifications/${item.id}`));
          } catch (e) {
            Alert.alert('Error', 'Could not delete notification.');
          }
        },
      },
    ]);
  };

  const loadVideoPreviewFromUrl = async (url, overwriteExistingText = false) => {
    const clean = String(url || '').trim();
    if (!clean || !clean.includes('.')) return;

    const platform = detectVideoPlatform(clean);
    if (platform.key === 'youtube_playlist') setVMediaType('playlist');

    const instantThumb = getInstantThumbnailFromUrl(clean);
    if (instantThumb) setVThumbUrl(instantThumb);

    setFetchingVideoMeta(true);
    try {
      const meta = await fetchVideoMetadata(clean);
      if (meta.thumbnailUrl) setVThumbUrl(meta.thumbnailUrl);
      if (meta.title) setVTitle((prev) => (overwriteExistingText || !prev.trim() ? meta.title : prev));
      if (meta.creatorName) setVCreator((prev) => (overwriteExistingText || !prev.trim() ? meta.creatorName : prev));
    } finally {
      setFetchingVideoMeta(false);
    }
  };

  const openNewVideoModal = () => {
    setEditingVideoId(null);
    setVLink('');
    setVTitle('');
    setVCreator('');
    setVMediaType('video');
    setVThumbUrl('');
    setVEndDate(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
    setVSendPush(true);
    setShowVideoModal(true);
  };

  const openEditVideoModal = (item) => {
    setEditingVideoId(item.id);
    setVLink(item.link || '');
    setVTitle(item.title || '');
    setVCreator(item.creatorName || '');
    setVMediaType(item.mediaType || 'video');
    setVThumbUrl(item.thumbnailUrl || '');
    setVEndDate(new Date(Number(item.endTime) || Date.now() + 7 * 24 * 60 * 60 * 1000));
    setVSendPush(false);
    setShowVideoModal(true);
  };

  const handleSaveVideo = async () => {
    const cleanLink = vLink.trim();
    if (!cleanLink) {
      Alert.alert('Required', 'Please paste the YouTube or Social Media video/playlist link.');
      return;
    }
    if (!vTitle.trim()) {
      Alert.alert('Required', 'Please enter a title for this video or playlist.');
      return;
    }
    const endMs = vEndDate.getTime();
    if (endMs <= Date.now()) {
      Alert.alert('Invalid End Time', 'End time must be in the future.');
      return;
    }

    setSavingVideo(true);
    try {
      let resolvedThumb = vThumbUrl.trim() || getInstantThumbnailFromUrl(cleanLink);
      if (!resolvedThumb) {
        const meta = await fetchVideoMetadata(cleanLink);
        resolvedThumb = meta.thumbnailUrl || '';
      }

      const targetRef = editingVideoId
        ? ref(db, `socialVideos/${editingVideoId}`)
        : push(ref(db, 'socialVideos'));

      const payload = {
        link: /^https?:\/\//i.test(cleanLink) ? cleanLink : `https://${cleanLink}`,
        title: vTitle.trim(),
        creatorName: vCreator.trim(),
        mediaType: vMediaType,
        thumbnailUrl: resolvedThumb,
        endTime: endMs,
        createdAt: editingVideoId ? undefined : Date.now(),
        updatedBy: userEmail,
        updatedAt: Date.now(),
      };
      if (!payload.createdAt) {
        const existing = videosList.find((x) => x.id === editingVideoId);
        payload.createdAt = existing?.createdAt || Date.now();
      }

      await set(targetRef, payload);

      if (vSendPush) {
        await sendExpoPushToAllUsers(
          `🎬 ${payload.title}`,
          payload.creatorName ? `By ${payload.creatorName} • Watch now` : 'Watch new featured video in Adventist Tamil Tool',
          { screen: 'Home', type: 'social_video' }
        );
      }

      setShowVideoModal(false);
      Alert.alert('Published!', 'Video is now live on the Home Screen.');
    } catch (e) {
      Alert.alert('Save Failed', e?.message || 'Could not publish video.');
    } finally {
      setSavingVideo(false);
    }
  };

  const handleDeleteVideo = (item) => {
    Alert.alert('Delete Video', `Remove "${item.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await remove(ref(db, `socialVideos/${item.id}`));
          } catch (e) {
            Alert.alert('Error', 'Could not delete video.');
          }
        },
      },
    ]);
  };

  const orderedHomeSections =
    homeOrder === HOME_ORDER_VIDEOS_FIRST
      ? [HOME_SECTION_META.videos, HOME_SECTION_META.zoom]
      : [HOME_SECTION_META.zoom, HOME_SECTION_META.videos];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <LinearGradient
        colors={isDark ? ['#0A1929', colors.background] : ['#FFFFFF', colors.background]}
        style={StyleSheet.absoluteFillObject}
      />

      <SafeAreaView style={{ flex: 1 }} edges={['top']}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <View style={[styles.backBtn, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Ionicons name="chevron-back" size={26} color={colors.primary} />
            </View>
          </TouchableOpacity>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <MixedText style={{ color: colors.text, fontSize: typography.h2.fontSize, fontWeight: 'bold' }}>
              Admin Panel
            </MixedText>
            <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize }}>
              {userEmail}
            </MixedText>
          </View>
          <View style={{ width: 46 }} />
        </View>

        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
          {/* ImgBB API Key Card */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: imgbbKey ? colors.border : '#FF9F0A' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                <Ionicons name="key-outline" size={20} color={imgbbKey ? '#30D158' : '#FF9F0A'} />
                <View style={{ marginLeft: 10, flex: 1 }}>
                  <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.body.fontSize }}>
                    ImgBB Poster Key {imgbbKey ? '(Ready)' : '(Setup Needed)'}
                  </MixedText>
                  <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize }}>
                    {imgbbKey ? 'Auto-deletes posters after meeting end time' : 'Paste your ImgBB API key once to upload posters'}
                  </MixedText>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setEditingKey(!editingKey)}
                style={[styles.smallOutlineBtn, { borderColor: colors.primary }]}
              >
                <MixedText style={{ color: colors.primary, fontWeight: 'bold', fontSize: 12 }}>
                  {editingKey ? 'Close' : imgbbKey ? 'Edit' : 'Set Key'}
                </MixedText>
              </TouchableOpacity>
            </View>

            {(editingKey || !imgbbKey) && (
              <View style={{ marginTop: 12 }}>
                <TextInput
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: isDark ? '#0D1724' : '#F8FAFC' }]}
                  placeholder="Paste ImgBB API Key here"
                  placeholderTextColor={colors.subtext}
                  value={tempKeyInput}
                  onChangeText={setTempKeyInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity
                  onPress={handleSaveImgbbKey}
                  disabled={savingKey}
                  style={[styles.primaryBtn, { backgroundColor: colors.primary, marginTop: 10 }]}
                >
                  {savingKey ? (
                    <ActivityIndicator size="small" color={isDark ? '#000' : '#FFF'} />
                  ) : (
                    <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold' }}>Save ImgBB Key</MixedText>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Home Screen Section Order */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={[styles.orderHeaderIcon, { backgroundColor: colors.glow }]}>
                <Ionicons name="swap-vertical" size={18} color={colors.primary} />
              </View>
              <View style={{ flex: 1, marginLeft: 10 }}>
                <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.title.fontSize }}>
                  Home Screen Order
                </MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2 }}>
                  Choose which section appears first on the Home screen.
                </MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2, fontFamily: 'Tamil003' }}>
                  எந்தப் பகுதி முதலில் தெரிய வேண்டும் என்பதைத் தேர்வு செய்யுங்கள்.
                </MixedText>
              </View>
              {savingHomeOrder && <ActivityIndicator size="small" color={colors.primary} />}
            </View>

            {orderedHomeSections.map((item, index) => (
              <View
                key={item.key}
                style={[
                  styles.orderRow,
                  {
                    borderColor: colors.border,
                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.02)',
                  },
                ]}
              >
                <View
                  style={[
                    styles.orderIndexBadge,
                    { backgroundColor: index === 0 ? colors.primary : colors.glow },
                  ]}
                >
                  <MixedText
                    style={{
                      color: index === 0 ? (isDark ? '#000' : '#FFF') : colors.primary,
                      fontSize: 11,
                      fontWeight: 'bold',
                    }}
                  >
                    {index + 1}
                  </MixedText>
                </View>
                <Ionicons name={item.icon} size={18} color={colors.primary} style={{ marginLeft: 10 }} />
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.body.fontSize }}>
                    {item.label}
                  </MixedText>
                  <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, fontFamily: 'Tamil003' }}>
                    {item.tamil}
                  </MixedText>
                </View>
                <TouchableOpacity
                  onPress={() => handleMoveHomeSection(index, -1)}
                  disabled={index === 0 || savingHomeOrder}
                  accessibilityRole="button"
                  accessibilityLabel={`Move ${item.label} up`}
                  style={[styles.orderArrowBtn, { borderColor: colors.border, opacity: index === 0 ? 0.3 : 1 }]}
                >
                  <Ionicons name="arrow-up" size={16} color={colors.primary} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleMoveHomeSection(index, 1)}
                  disabled={index === 1 || savingHomeOrder}
                  accessibilityRole="button"
                  accessibilityLabel={`Move ${item.label} down`}
                  style={[styles.orderArrowBtn, { borderColor: colors.border, marginLeft: 6, opacity: index === 1 ? 0.3 : 1 }]}
                >
                  <Ionicons name="arrow-down" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>
            ))}
          </View>

          {/* Segmented Tabs */}
          <View style={[styles.tabRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <TouchableOpacity
              onPress={() => setActiveTab('meetings')}
              style={[styles.tabBtn, activeTab === 'meetings' && { backgroundColor: colors.primary }]}
            >
              <Ionicons name="videocam" size={15} color={activeTab === 'meetings' ? (isDark ? '#000' : '#FFF') : colors.subtext} />
              <MixedText
                numberOfLines={1}
                style={{
                  marginLeft: 5,
                  fontWeight: 'bold',
                  fontSize: 12,
                  color: activeTab === 'meetings' ? (isDark ? '#000' : '#FFF') : colors.subtext,
                }}
              >
                Zoom ({meetings.length})
              </MixedText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setActiveTab('videos')}
              style={[styles.tabBtn, activeTab === 'videos' && { backgroundColor: colors.primary }]}
            >
              <Ionicons name="logo-youtube" size={15} color={activeTab === 'videos' ? (isDark ? '#000' : '#FFF') : colors.subtext} />
              <MixedText
                numberOfLines={1}
                style={{
                  marginLeft: 5,
                  fontWeight: 'bold',
                  fontSize: 12,
                  color: activeTab === 'videos' ? (isDark ? '#000' : '#FFF') : colors.subtext,
                }}
              >
                Videos ({videosList.length})
              </MixedText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setActiveTab('notifications')}
              style={[styles.tabBtn, activeTab === 'notifications' && { backgroundColor: colors.primary }]}
            >
              <Ionicons name="notifications" size={15} color={activeTab === 'notifications' ? (isDark ? '#000' : '#FFF') : colors.subtext} />
              <MixedText
                numberOfLines={1}
                style={{
                  marginLeft: 5,
                  fontWeight: 'bold',
                  fontSize: 12,
                  color: activeTab === 'notifications' ? (isDark ? '#000' : '#FFF') : colors.subtext,
                }}
              >
                Alerts ({notificationsList.length})
              </MixedText>
            </TouchableOpacity>
          </View>

          {activeTab === 'meetings' ? (
            <View>
              <TouchableOpacity
                onPress={openNewMeetingModal}
                style={[styles.addBigBtn, { backgroundColor: colors.primary }]}
              >
                <Ionicons name="add-circle" size={22} color={isDark ? '#000' : '#FFF'} />
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold', fontSize: 16, marginLeft: 8 }}>
                  Add New Zoom Meeting
                </MixedText>
              </TouchableOpacity>

              {meetings.length === 0 ? (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center', paddingVertical: 28 }]}>
                  <MixedText style={{ color: colors.subtext }}>No active Zoom meetings scheduled.</MixedText>
                </View>
              ) : (
                meetings.map((item) => (
                  <View key={item.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                      {!!item.posterUrl && (
                        <Image
                          source={{ uri: item.posterUrl }}
                          style={{ width: 64, height: 64, borderRadius: 10, marginRight: 12, backgroundColor: '#111' }}
                          resizeMode="contain"
                        />
                      )}
                      <View style={{ flex: 1 }}>
                        <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.title.fontSize }}>
                          {item.title}
                        </MixedText>
                        <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, marginTop: 3 }}>
                          Start: {formatDateTimeShort(item.startTime)}
                        </MixedText>
                        <MixedText style={{ color: '#FF9F0A', fontSize: typography.caption.fontSize, marginTop: 2 }}>
                          Hidden End: {formatDateTimeShort(item.endTime)}
                        </MixedText>
                      </View>
                    </View>

                    <View style={styles.itemActionRow}>
                      <TouchableOpacity
                        onPress={() => openEditMeetingModal(item, false)}
                        style={[styles.itemActionBtn, { borderColor: colors.border }]}
                      >
                        <Ionicons name="create-outline" size={16} color={colors.primary} />
                        <MixedText style={{ color: colors.text, marginLeft: 5, fontSize: 12, fontWeight: 'bold' }}>Edit</MixedText>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => openEditMeetingModal(item, true)}
                        style={[styles.itemActionBtn, { borderColor: colors.border }]}
                      >
                        <Ionicons name="copy-outline" size={16} color="#30D158" />
                        <MixedText style={{ color: colors.text, marginLeft: 5, fontSize: 12, fontWeight: 'bold' }}>Duplicate</MixedText>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteMeeting(item)}
                        style={[styles.itemActionBtn, { borderColor: 'rgba(255,69,58,0.4)' }]}
                      >
                        <Ionicons name="trash-outline" size={16} color="#FF453A" />
                        <MixedText style={{ color: '#FF453A', marginLeft: 5, fontSize: 12, fontWeight: 'bold' }}>Delete</MixedText>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </View>
          ) : activeTab === 'videos' ? (
            <View>
              <TouchableOpacity
                onPress={openNewVideoModal}
                style={[styles.addBigBtn, { backgroundColor: colors.primary }]}
              >
                <Ionicons name="add-circle" size={22} color={isDark ? '#000' : '#FFF'} />
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold', fontSize: 16, marginLeft: 8 }}>
                  Add YouTube / Social Video
                </MixedText>
              </TouchableOpacity>

              {videosList.length === 0 ? (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center', paddingVertical: 28 }]}>
                  <MixedText style={{ color: colors.subtext }}>No active videos scheduled.</MixedText>
                </View>
              ) : (
                videosList.map((item) => (
                  <View key={item.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                      {!!item.thumbnailUrl && (
                        <Image
                          source={{ uri: item.thumbnailUrl }}
                          style={{ width: 88, height: 56, borderRadius: 10, marginRight: 12, backgroundColor: '#111' }}
                          resizeMode="cover"
                        />
                      )}
                      <View style={{ flex: 1 }}>
                        <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.title.fontSize }}>
                          {item.title}
                        </MixedText>
                        {!!item.creatorName && (
                          <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, marginTop: 2 }}>
                            Creator: {item.creatorName}
                          </MixedText>
                        )}
                        <MixedText style={{ color: '#FF9F0A', fontSize: typography.caption.fontSize, marginTop: 2 }}>
                          Hidden End: {formatDateTimeShort(item.endTime)}
                        </MixedText>
                      </View>
                    </View>

                    <View style={styles.itemActionRow}>
                      <TouchableOpacity
                        onPress={() => openEditVideoModal(item)}
                        style={[styles.itemActionBtn, { borderColor: colors.border }]}
                      >
                        <Ionicons name="create-outline" size={16} color={colors.primary} />
                        <MixedText style={{ color: colors.text, marginLeft: 5, fontSize: 12, fontWeight: 'bold' }}>Edit</MixedText>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteVideo(item)}
                        style={[styles.itemActionBtn, { borderColor: 'rgba(255,69,58,0.4)' }]}
                      >
                        <Ionicons name="trash-outline" size={16} color="#FF453A" />
                        <MixedText style={{ color: '#FF453A', marginLeft: 5, fontSize: 12, fontWeight: 'bold' }}>Delete</MixedText>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </View>
          ) : (
            <View>
              <TouchableOpacity
                onPress={openNewNotifModal}
                style={[styles.addBigBtn, { backgroundColor: colors.primary }]}
              >
                <Ionicons name="add-circle" size={22} color={isDark ? '#000' : '#FFF'} />
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold', fontSize: 16, marginLeft: 8 }}>
                  Add New App Notification
                </MixedText>
              </TouchableOpacity>

              {notificationsList.length === 0 ? (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center', paddingVertical: 28 }]}>
                  <MixedText style={{ color: colors.subtext }}>No notifications published yet.</MixedText>
                </View>
              ) : (
                notificationsList.map((item) => (
                  <View key={item.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.title.fontSize }}>
                      {item.titleEn}
                    </MixedText>
                    {!!item.titleTa && (
                      <MixedText style={{ color: colors.primary, fontFamily: 'Tamil003', marginTop: 2 }}>
                        {item.titleTa}
                      </MixedText>
                    )}
                    {!!item.descEn && (
                      <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, marginTop: 4 }}>
                        {item.descEn}
                      </MixedText>
                    )}
                    <View style={styles.itemActionRow}>
                      <TouchableOpacity
                        onPress={() => openEditNotifModal(item)}
                        style={[styles.itemActionBtn, { borderColor: colors.border }]}
                      >
                        <Ionicons name="create-outline" size={16} color={colors.primary} />
                        <MixedText style={{ color: colors.text, marginLeft: 5, fontSize: 12, fontWeight: 'bold' }}>Edit</MixedText>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteNotif(item)}
                        style={[styles.itemActionBtn, { borderColor: 'rgba(255,69,58,0.4)' }]}
                      >
                        <Ionicons name="trash-outline" size={16} color="#FF453A" />
                        <MixedText style={{ color: '#FF453A', marginLeft: 5, fontSize: 12, fontWeight: 'bold' }}>Delete</MixedText>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>

      {/* ADD / EDIT MEETING MODAL */}
      <Modal visible={showMeetingModal} animationType="slide" onRequestClose={() => setShowMeetingModal(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'bottom']}>
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <TouchableOpacity onPress={() => setShowMeetingModal(false)}>
              <Ionicons name="close" size={28} color={colors.text} />
            </TouchableOpacity>
            <MixedText style={{ color: colors.text, fontSize: typography.h2.fontSize, fontWeight: 'bold' }}>
              {editingMeetingId ? 'Edit Zoom Meeting' : 'New Zoom Meeting'}
            </MixedText>
            <View style={{ width: 28 }} />
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
            {/* Poster Picker */}
            <MixedText style={[styles.label, { color: colors.text }]}>Meeting Poster (Landscape or Portrait)</MixedText>
            <TouchableOpacity
              onPress={handlePickPoster}
              style={[styles.posterPickerBox, { borderColor: colors.border, backgroundColor: colors.card }]}
            >
              {mPosterPreview ? (
                <Image source={{ uri: mPosterPreview }} style={{ width: '100%', height: 190 }} resizeMode="contain" />
              ) : (
                <View style={{ alignItems: 'center' }}>
                  <Ionicons name="image-outline" size={34} color={colors.primary} />
                  <MixedText style={{ color: colors.subtext, marginTop: 6 }}>Tap to Pick Poster from Gallery</MixedText>
                </View>
              )}
            </TouchableOpacity>
            {!!mPosterPreview && (
              <TouchableOpacity onPress={() => { setMPosterPreview(''); setMPosterBase64(''); }} style={{ alignSelf: 'flex-end', marginTop: 6 }}>
                <MixedText style={{ color: '#FF453A', fontSize: 12, fontWeight: 'bold' }}>Remove Poster</MixedText>
              </TouchableOpacity>
            )}

            <MixedText style={[styles.label, { color: colors.text }]}>Meeting Title *</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="e.g. Youth Prayer Meeting / சிறப்பு ஜெப கூட்டம்"
              placeholderTextColor={colors.subtext}
              value={mTitle}
              onChangeText={setMTitle}
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Details / Speaker</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card, minHeight: 74, textAlignVertical: 'top' }]}
              placeholder="Speaker name, topic, or notes..."
              placeholderTextColor={colors.subtext}
              value={mDetails}
              onChangeText={setMDetails}
              multiline
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Zoom Link *</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="https://us02web.zoom.us/j/..."
              placeholderTextColor={colors.subtext}
              value={mZoomLink}
              onChangeText={handleZoomLinkChange}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <MixedText style={[styles.label, { color: colors.text }]}>Zoom ID</MixedText>
                <TextInput
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
                  placeholder="123 456 7890"
                  placeholderTextColor={colors.subtext}
                  value={mZoomId}
                  onChangeText={setMZoomId}
                />
              </View>
              <View style={{ flex: 1 }}>
                <MixedText style={[styles.label, { color: colors.text }]}>Passcode</MixedText>
                <TextInput
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
                  placeholder="123456"
                  placeholderTextColor={colors.subtext}
                  value={mPasscode}
                  onChangeText={setMPasscode}
                />
              </View>
            </View>

            {/* Start Date & Time */}
            <MixedText style={[styles.label, { color: colors.text }]}>Start Date & Time (Shown to Users)</MixedText>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setPickerState({ target: 'start', mode: 'date' })}
                style={[styles.pickerBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
              >
                <Ionicons name="calendar-outline" size={18} color={colors.primary} />
                <MixedText style={{ color: colors.text, marginLeft: 8 }}>{mStartDate.toLocaleDateString()}</MixedText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setPickerState({ target: 'start', mode: 'time' })}
                style={[styles.pickerBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
              >
                <Ionicons name="time-outline" size={18} color={colors.primary} />
                <MixedText style={{ color: colors.text, marginLeft: 8 }}>
                  {mStartDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </MixedText>
              </TouchableOpacity>
            </View>

            {/* Hidden End Date & Time */}
            <MixedText style={[styles.label, { color: '#FF9F0A' }]}>
              End Date & Time (Hidden from Users — Auto-deletes Meeting & Poster)
            </MixedText>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setPickerState({ target: 'end', mode: 'date' })}
                style={[styles.pickerBtn, { borderColor: '#FF9F0A', backgroundColor: colors.card }]}
              >
                <Ionicons name="calendar-outline" size={18} color="#FF9F0A" />
                <MixedText style={{ color: colors.text, marginLeft: 8 }}>{mEndDate.toLocaleDateString()}</MixedText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setPickerState({ target: 'end', mode: 'time' })}
                style={[styles.pickerBtn, { borderColor: '#FF9F0A', backgroundColor: colors.card }]}
              >
                <Ionicons name="time-outline" size={18} color="#FF9F0A" />
                <MixedText style={{ color: colors.text, marginLeft: 8 }}>
                  {mEndDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </MixedText>
              </TouchableOpacity>
            </View>

            {pickerState && pickerState.target !== 'videoEnd' && (
              <DateTimePicker
                value={pickerState.target === 'start' ? mStartDate : mEndDate}
                mode={pickerState.mode}
                is24Hour={false}
                onChange={handleDateChange}
              />
            )}

            <View style={[styles.switchRow, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <MixedText style={{ color: colors.text, fontWeight: 'bold' }}>Send Push Alert to All Users</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: 12 }}>Notify users even when app is closed</MixedText>
              </View>
              <Switch value={mSendPush} onValueChange={setMSendPush} trackColor={{ true: colors.primary }} />
            </View>

            <TouchableOpacity
              onPress={handleSaveMeeting}
              disabled={savingMeeting}
              style={[styles.addBigBtn, { backgroundColor: colors.primary, marginTop: 20 }]}
            >
              {savingMeeting ? (
                <ActivityIndicator size="small" color={isDark ? '#000' : '#FFF'} />
              ) : (
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold', fontSize: 16 }}>
                  {editingMeetingId ? 'Update Meeting' : 'Publish Zoom Meeting'}
                </MixedText>
              )}
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* ADD / EDIT NOTIFICATION MODAL */}
      <Modal visible={showNotifModal} animationType="slide" onRequestClose={() => setShowNotifModal(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'bottom']}>
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <TouchableOpacity onPress={() => setShowNotifModal(false)}>
              <Ionicons name="close" size={28} color={colors.text} />
            </TouchableOpacity>
            <MixedText style={{ color: colors.text, fontSize: typography.h2.fontSize, fontWeight: 'bold' }}>
              {editingNotifId ? 'Edit Notification' : 'New App Notification'}
            </MixedText>
            <View style={{ width: 28 }} />
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
            <MixedText style={[styles.label, { color: colors.text }]}>Title (English)</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="New Announcement"
              placeholderTextColor={colors.subtext}
              value={nTitleEn}
              onChangeText={setNTitleEn}
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Title (Tamil)</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="புதிய அறிவிப்பு"
              placeholderTextColor={colors.subtext}
              value={nTitleTa}
              onChangeText={setNTitleTa}
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Description (English)</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card, minHeight: 68, textAlignVertical: 'top' }]}
              placeholder="Details..."
              placeholderTextColor={colors.subtext}
              value={nDescEn}
              onChangeText={setNDescEn}
              multiline
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Description (Tamil)</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card, minHeight: 68, textAlignVertical: 'top' }]}
              placeholder="விவரங்கள்..."
              placeholderTextColor={colors.subtext}
              value={nDescTa}
              onChangeText={setNDescTa}
              multiline
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Action Type</MixedText>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
              {[
                { key: 'info', label: 'Info Only' },
                { key: 'navigate', label: 'Open Screen' },
                { key: 'store_update', label: 'App Update' },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => setNActionType(opt.key)}
                  style={[
                    styles.chipBtn,
                    { borderColor: colors.border, backgroundColor: nActionType === opt.key ? colors.primary : colors.card },
                  ]}
                >
                  <MixedText style={{ color: nActionType === opt.key ? (isDark ? '#000' : '#FFF') : colors.text, fontWeight: 'bold', fontSize: 12 }}>
                    {opt.label}
                  </MixedText>
                </TouchableOpacity>
              ))}
            </View>

            {nActionType === 'navigate' && (
              <View>
                <MixedText style={[styles.label, { color: colors.text }]}>Target Screen</MixedText>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {TARGET_SCREENS.map((scr) => (
                    <TouchableOpacity
                      key={scr.value}
                      onPress={() => setNTargetScreen(scr.value)}
                      style={[
                        styles.chipBtn,
                        { borderColor: colors.border, backgroundColor: nTargetScreen === scr.value ? colors.primary : colors.card },
                      ]}
                    >
                      <MixedText style={{ color: nTargetScreen === scr.value ? (isDark ? '#000' : '#FFF') : colors.text, fontSize: 12 }}>
                        {scr.label}
                      </MixedText>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            {nActionType === 'store_update' && (
              <View>
                <MixedText style={[styles.label, { color: colors.text }]}>Required App Version (e.g. 2.6.0)</MixedText>
                <TextInput
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
                  placeholder="2.6.0"
                  placeholderTextColor={colors.subtext}
                  value={nVersionReq}
                  onChangeText={setNVersionReq}
                />
                <View style={[styles.switchRow, { borderColor: colors.border, backgroundColor: colors.card }]}>
                  <MixedText style={{ color: colors.text, fontWeight: 'bold' }}>Show Store Update Popup</MixedText>
                  <Switch value={nIsForced} onValueChange={setNIsForced} trackColor={{ true: colors.primary }} />
                </View>
              </View>
            )}

            {nActionType !== 'info' && (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <MixedText style={[styles.label, { color: colors.text }]}>Button (En)</MixedText>
                  <TextInput
                    style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
                    value={nButtonEn}
                    onChangeText={setNButtonEn}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <MixedText style={[styles.label, { color: colors.text }]}>Button (Ta)</MixedText>
                  <TextInput
                    style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
                    value={nButtonTa}
                    onChangeText={setNButtonTa}
                  />
                </View>
              </View>
            )}

            <View style={[styles.switchRow, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <MixedText style={{ color: colors.text, fontWeight: 'bold' }}>Send Push Alert to All Users</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: 12 }}>Send mobile notification immediately</MixedText>
              </View>
              <Switch value={nSendPush} onValueChange={setNSendPush} trackColor={{ true: colors.primary }} />
            </View>

            <TouchableOpacity
              onPress={handleSaveNotif}
              disabled={savingNotif}
              style={[styles.addBigBtn, { backgroundColor: colors.primary, marginTop: 20 }]}
            >
              {savingNotif ? (
                <ActivityIndicator size="small" color={isDark ? '#000' : '#FFF'} />
              ) : (
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold', fontSize: 16 }}>
                  {editingNotifId ? 'Update Notification' : 'Publish Notification'}
                </MixedText>
              )}
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* ADD / EDIT YOUTUBE & SOCIAL VIDEO MODAL */}
      <Modal visible={showVideoModal} animationType="slide" onRequestClose={() => setShowVideoModal(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'bottom']}>
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <TouchableOpacity onPress={() => setShowVideoModal(false)}>
              <Ionicons name="close" size={28} color={colors.text} />
            </TouchableOpacity>
            <MixedText style={{ color: colors.text, fontSize: typography.h2.fontSize, fontWeight: 'bold' }}>
              {editingVideoId ? 'Edit Video' : 'Add YouTube / Social Video'}
            </MixedText>
            <View style={{ width: 28 }} />
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
            <MixedText style={[styles.label, { color: colors.text }]}>Video or Playlist Link *</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="Paste YouTube, Playlist, Instagram, or Facebook link..."
              placeholderTextColor={colors.subtext}
              value={vLink}
              onChangeText={(txt) => {
                setVLink(txt);
                loadVideoPreviewFromUrl(txt, false);
              }}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
              <MixedText style={{ color: colors.subtext, fontSize: 12 }}>
                {fetchingVideoMeta ? 'Loading thumbnail preview...' : 'Thumbnail auto-loads from link'}
              </MixedText>
              <TouchableOpacity
                onPress={() => loadVideoPreviewFromUrl(vLink, true)}
                style={[styles.smallOutlineBtn, { borderColor: colors.primary }]}
              >
                <MixedText style={{ color: colors.primary, fontSize: 12, fontWeight: 'bold' }}>
                  Auto-Load Preview
                </MixedText>
              </TouchableOpacity>
            </View>

            {/* Thumbnail Preview */}
            <View style={[styles.posterPickerBox, { borderColor: colors.border, backgroundColor: colors.card, marginTop: 12, height: 175 }]}>
              {fetchingVideoMeta && !vThumbUrl ? (
                <ActivityIndicator size="large" color={colors.primary} />
              ) : vThumbUrl ? (
                <Image source={{ uri: vThumbUrl }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
              ) : (
                <View style={{ alignItems: 'center' }}>
                  <Ionicons name="logo-youtube" size={38} color={colors.subtext} />
                  <MixedText style={{ color: colors.subtext, marginTop: 6, fontSize: 12 }}>
                    Thumbnail preview will appear here
                  </MixedText>
                </View>
              )}
            </View>

            <MixedText style={[styles.label, { color: colors.text }]}>Video Type</MixedText>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {[
                { key: 'video', label: 'Single Video' },
                { key: 'playlist', label: 'Playlist' },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => setVMediaType(opt.key)}
                  style={[
                    styles.chipBtn,
                    { flex: 1, alignItems: 'center', borderColor: colors.border, backgroundColor: vMediaType === opt.key ? colors.primary : colors.card },
                  ]}
                >
                  <MixedText style={{ color: vMediaType === opt.key ? (isDark ? '#000' : '#FFF') : colors.text, fontWeight: 'bold' }}>
                    {opt.label}
                  </MixedText>
                </TouchableOpacity>
              ))}
            </View>

            <MixedText style={[styles.label, { color: colors.text }]}>Video / Playlist Title *</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="e.g. Sabbath Sermon / சிறப்பு பாடல்"
              placeholderTextColor={colors.subtext}
              value={vTitle}
              onChangeText={setVTitle}
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Content Creator Name</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="e.g. Amazing Faith Ministries / Pr. Kedwik"
              placeholderTextColor={colors.subtext}
              value={vCreator}
              onChangeText={setVCreator}
            />

            <MixedText style={[styles.label, { color: colors.text }]}>Thumbnail URL (Auto-filled, optional edit)</MixedText>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
              placeholder="https://..."
              placeholderTextColor={colors.subtext}
              value={vThumbUrl}
              onChangeText={setVThumbUrl}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <MixedText style={[styles.label, { color: '#FF9F0A' }]}>
              End Date & Time (Hidden from Users — Auto-hides Video)
            </MixedText>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setPickerState({ target: 'videoEnd', mode: 'date' })}
                style={[styles.pickerBtn, { borderColor: '#FF9F0A', backgroundColor: colors.card }]}
              >
                <Ionicons name="calendar-outline" size={18} color="#FF9F0A" />
                <MixedText style={{ color: colors.text, marginLeft: 8 }}>{vEndDate.toLocaleDateString()}</MixedText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setPickerState({ target: 'videoEnd', mode: 'time' })}
                style={[styles.pickerBtn, { borderColor: '#FF9F0A', backgroundColor: colors.card }]}
              >
                <Ionicons name="time-outline" size={18} color="#FF9F0A" />
                <MixedText style={{ color: colors.text, marginLeft: 8 }}>
                  {vEndDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </MixedText>
              </TouchableOpacity>
            </View>

            {pickerState && pickerState.target === 'videoEnd' && (
              <DateTimePicker
                value={vEndDate}
                mode={pickerState.mode}
                is24Hour={false}
                onChange={handleDateChange}
              />
            )}

            <View style={[styles.switchRow, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <MixedText style={{ color: colors.text, fontWeight: 'bold' }}>Send Push Alert to All Users</MixedText>
                <MixedText style={{ color: colors.subtext, fontSize: 12 }}>Notify users about this video</MixedText>
              </View>
              <Switch value={vSendPush} onValueChange={setVSendPush} trackColor={{ true: colors.primary }} />
            </View>

            <TouchableOpacity
              onPress={handleSaveVideo}
              disabled={savingVideo}
              style={[styles.addBigBtn, { backgroundColor: colors.primary, marginTop: 20 }]}
            >
              {savingVideo ? (
                <ActivityIndicator size="small" color={isDark ? '#000' : '#FFF'} />
              ) : (
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold', fontSize: 16 }}>
                  {editingVideoId ? 'Update Video' : 'Publish Video'}
                </MixedText>
              )}
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14,
  },
  smallOutlineBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  tabRow: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: 1,
    padding: 4,
    marginBottom: 14,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 12,
  },
  addBigBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 16,
    marginBottom: 14,
  },
  primaryBtn: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: 'center',
  },
  itemActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  itemActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  label: {
    fontWeight: 'bold',
    fontSize: 13,
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
  },
  posterPickerBox: {
    height: 196,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  pickerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginTop: 16,
  },
  chipBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  orderHeaderIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    marginTop: 10,
  },
  orderIndexBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderArrowBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
