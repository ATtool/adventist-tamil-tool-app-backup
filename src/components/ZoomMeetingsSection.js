import MixedText from './MixedText';
import { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Image,
  Modal,
  Animated,
  Linking,
  Alert,
  Share,
  AppState,
  ActivityIndicator,
  ScrollView,
  Platform,
  Dimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { isRunningInExpoGo } from 'expo';
import { ref, onValue } from 'firebase/database';
import { db } from '../../firebaseSetup';
import { useSettings } from '../context/SettingsContext';
import { isHomeLayoutEntry } from '../utils/homeLayoutHelper';

const { width, height } = Dimensions.get('window');
const CACHE_KEY = '@zoom_meetings_cache';
const POSTER_CACHE_DIR = `${FileSystem.cacheDirectory}zoom_posters/`;

function formatMeetingStartTime(timestamp) {
  if (!timestamp) return '';
  try {
    const d = new Date(Number(timestamp));
    return d.toLocaleString('en-US', {
      weekday: 'short',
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

function buildZoomDeepLink(meeting) {
  const cleanId = String(meeting.zoomId || '').replace(/[^0-9]/g, '');
  const link = String(meeting.zoomLink || '').trim();
  const pwd = String(meeting.passcode || '').trim();

  if (cleanId) {
    let url = `zoomus://zoom.us/join?action=join&confno=${encodeURIComponent(cleanId)}`;
    if (pwd) url += `&pwd=${encodeURIComponent(pwd)}`;
    return url;
  }

  // Extract meeting number from a standard Zoom HTTPS URL if zoomId wasn't filled
  const idMatch = link.match(/\/j\/(\d+)/);
  if (idMatch?.[1]) {
    let url = `zoomus://zoom.us/join?action=join&confno=${idMatch[1]}`;
    const pwdMatch = link.match(/[?&]pwd=([^&#]+)/);
    if (pwdMatch?.[1]) url += `&pwd=${pwdMatch[1]}`;
    return url;
  }

  return null;
}

async function cleanupExpiredPosterCache(activeIds) {
  try {
    const dirInfo = await FileSystem.getInfoAsync(POSTER_CACHE_DIR);
    if (!dirInfo.exists) return;
    const files = await FileSystem.readDirectoryAsync(POSTER_CACHE_DIR);
    for (const file of files) {
      const stillActive = activeIds.some((id) => file.startsWith(`poster_${id}_`));
      if (!stillActive) {
        await FileSystem.deleteAsync(`${POSTER_CACHE_DIR}${file}`, { idempotent: true });
      }
    }
  } catch (e) {}
}

function MeetingCard({
  meeting,
  now,
  colors,
  isDark,
  typography,
  hapticsEnabled,
  onOpenPoster,
  onExpired,
}) {
  const opacityAnim = useRef(new Animated.Value(1)).current;
  const fadingOutRef = useRef(false);
  const [copiedField, setCopiedField] = useState(null);

  const isLive = Number(meeting.startTime) <= now && now < Number(meeting.endTime);
  const isExpired = now >= Number(meeting.endTime);

  useEffect(() => {
    if (isExpired && !fadingOutRef.current) {
      fadingOutRef.current = true;
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: 600,
        useNativeDriver: true,
      }).start(() => {
        if (onExpired) onExpired(meeting.id);
      });
    }
  }, [isExpired, meeting.id, onExpired, opacityAnim]);

  const copyText = async (value, label) => {
    if (!value) return;
    if (hapticsEnabled) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await Clipboard.setStringAsync(String(value));
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1600);
  };

  const handleJoinZoom = async () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const deepLink = buildZoomDeepLink(meeting);
    const webLink = String(meeting.zoomLink || '').trim();

    try {
      if (deepLink) {
        const canOpenZoom = await Linking.canOpenURL(deepLink);
        if (canOpenZoom) {
          await Linking.openURL(deepLink);
          return;
        }
      }
      if (webLink) {
        await Linking.openURL(webLink);
        return;
      }
      if (deepLink) {
        await Linking.openURL(deepLink);
        return;
      }
      Alert.alert('Link Unavailable', 'Zoom meeting link is not available.');
    } catch (e) {
      if (webLink) {
        Linking.openURL(webLink).catch(() =>
          Alert.alert('Cannot Open Zoom', 'Please install the Zoom app or check the meeting link.')
        );
      } else {
        Alert.alert('Cannot Open Zoom', 'Please install the Zoom app and try again.');
      }
    }
  };

  const handleAddToCalendar = async () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const startMs = Number(meeting.startTime) || Date.now();
    // Use a standard 1-hour duration in Calendar so the admin's hidden endTime stays private
    const defaultCalendarEnd = new Date(startMs + 60 * 60 * 1000);
    const startDate = new Date(startMs);

    const notesParts = [];
    if (meeting.details) notesParts.push(meeting.details);
    if (meeting.zoomLink) notesParts.push(`Zoom Link: ${meeting.zoomLink}`);
    if (meeting.zoomId) notesParts.push(`Meeting ID: ${meeting.zoomId}`);
    if (meeting.passcode) notesParts.push(`Passcode: ${meeting.passcode}`);
    const notes = notesParts.join('\n');

    try {
      if (!isRunningInExpoGo()) {
        const CalendarLegacy = require('expo-calendar/legacy');
        if (CalendarLegacy?.createEventInCalendarAsync) {
          await CalendarLegacy.createEventInCalendarAsync({
            title: meeting.title || 'Ministry Zoom Meeting',
            startDate,
            endDate: defaultCalendarEnd,
            location: meeting.zoomLink || 'Zoom Meeting',
            notes,
          });
          return;
        }
      }
    } catch (e) {
      // Fall through to Google Calendar URL fallback
    }

    const toGCalDate = (d) =>
      d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const gcalUrl =
      `https://calendar.google.com/calendar/render?action=TEMPLATE` +
      `&text=${encodeURIComponent(meeting.title || 'Ministry Zoom Meeting')}` +
      `&dates=${toGCalDate(startDate)}/${toGCalDate(defaultCalendarEnd)}` +
      `&details=${encodeURIComponent(notes)}` +
      `&location=${encodeURIComponent(meeting.zoomLink || 'Zoom')}`;
    Linking.openURL(gcalUrl).catch(() =>
      Alert.alert('Calendar Error', 'Could not open your calendar app.')
    );
  };

  return (
    <Animated.View
      style={[
        styles.meetingCard,
        {
          backgroundColor: colors.card,
          borderColor: isLive ? '#30D158' : colors.border,
          opacity: opacityAnim,
        },
      ]}
    >
      {/* Top Status Row */}
      <View style={styles.cardTopRow}>
        <View style={styles.badgeRow}>
          {isLive ? (
            <View style={[styles.statusBadge, { backgroundColor: 'rgba(48, 209, 88, 0.16)' }]}>
              <View style={styles.liveDot} />
              <MixedText style={[styles.statusBadgeText, { color: '#30D158' }]}>LIVE NOW</MixedText>
            </View>
          ) : (
            <View style={[styles.statusBadge, { backgroundColor: colors.glow }]}>
              <Ionicons name="videocam" size={12} color={colors.primary} style={{ marginRight: 5 }} />
              <MixedText style={[styles.statusBadgeText, { color: colors.primary }]}>UPCOMING ZOOM</MixedText>
            </View>
          )}
        </View>
      </View>

      {/* Big Highlighted Meeting Date & Time Banner */}
      <View
        style={[
          styles.dateHighlightBox,
          {
            backgroundColor: isDark ? 'rgba(255, 215, 0, 0.14)' : 'rgba(0, 119, 230, 0.10)',
            borderColor: isDark ? 'rgba(255, 215, 0, 0.45)' : 'rgba(0, 119, 230, 0.35)',
          },
        ]}
      >
        <Ionicons
          name="calendar"
          size={19}
          color={isDark ? '#FFD700' : colors.primary}
          style={{ marginRight: 8 }}
        />
        <MixedText
          style={{
            color: isDark ? '#FFD700' : colors.primary,
            fontSize: typography.title.fontSize + 1,
            fontWeight: 'bold',
            flex: 1,
          }}
        >
          {formatMeetingStartTime(meeting.startTime)}
        </MixedText>
      </View>

      {/* Poster (Supports both Landscape & Portrait cleanly without cropping) */}
      {!!meeting.posterUrl && (
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => onOpenPoster(meeting)}
          style={[
            styles.posterWrapper,
            { backgroundColor: isDark ? '#0B121C' : '#E2E8F0', borderColor: colors.border },
          ]}
        >
          <Image
            source={{ uri: meeting.posterUrl }}
            style={StyleSheet.absoluteFillObject}
            resizeMode="cover"
            blurRadius={20}
          />
          <View
            style={[
              StyleSheet.absoluteFillObject,
              { backgroundColor: isDark ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.28)' },
            ]}
          />
          <Image
            source={{ uri: meeting.posterUrl }}
            style={styles.posterImage}
            resizeMode="contain"
          />
          <View style={styles.posterHintBadge}>
            <Ionicons name="expand-outline" size={14} color="#FFF" />
            <MixedText style={styles.posterHintText}>View / Save</MixedText>
          </View>
        </TouchableOpacity>
      )}

      {/* Title & Details */}
      <MixedText
        style={{
          color: colors.text,
          fontSize: typography.h2.fontSize,
          fontWeight: 'bold',
          marginTop: meeting.posterUrl ? 12 : 4,
        }}
      >
        {meeting.title}
      </MixedText>

      {!!meeting.details && (
        <MixedText
          style={{
            color: colors.subtext,
            fontSize: typography.body.fontSize,
            marginTop: 5,
            lineHeight: typography.body.fontSize + 5,
          }}
        >
          {meeting.details}
        </MixedText>
      )}

      {/* Zoom Credentials Box */}
      {(!!meeting.zoomId || !!meeting.passcode) && (
        <View
          style={[
            styles.credentialsBox,
            { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC', borderColor: colors.border },
          ]}
        >
          {!!meeting.zoomId && (
            <View style={styles.credRow}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: '600' }}>
                  Zoom ID
                </MixedText>
                <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize + 3, fontWeight: 'bold', letterSpacing: 0.6, marginTop: 2 }}>
                  {meeting.zoomId}
                </MixedText>
              </View>
              <TouchableOpacity
                onPress={() => copyText(meeting.zoomId, 'id')}
                style={[styles.copyBtn, { borderColor: colors.primary }]}
              >
                <Ionicons
                  name={copiedField === 'id' ? 'checkmark' : 'copy-outline'}
                  size={15}
                  color={colors.primary}
                />
                <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, marginLeft: 4, fontWeight: 'bold' }}>
                  {copiedField === 'id' ? 'Copied' : 'Copy'}
                </MixedText>
              </TouchableOpacity>
            </View>
          )}

          {!!meeting.passcode && (
            <View
              style={[
                styles.credRow,
                !!meeting.zoomId && { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
              ]}
            >
              <View style={{ flex: 1, paddingRight: 8 }}>
                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: '600' }}>
                  Passcode
                </MixedText>
                <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize + 3, fontWeight: 'bold', letterSpacing: 0.6, marginTop: 2 }}>
                  {meeting.passcode}
                </MixedText>
              </View>
              <TouchableOpacity
                onPress={() => copyText(meeting.passcode, 'pwd')}
                style={[styles.copyBtn, { borderColor: colors.primary }]}
              >
                <Ionicons
                  name={copiedField === 'pwd' ? 'checkmark' : 'copy-outline'}
                  size={15}
                  color={colors.primary}
                />
                <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, marginLeft: 4, fontWeight: 'bold' }}>
                  {copiedField === 'pwd' ? 'Copied' : 'Copy'}
                </MixedText>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Action Buttons: Join Zoom + Add to Calendar */}
      <View style={styles.actionsRow}>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={handleJoinZoom}
          style={[styles.joinBtn, { backgroundColor: '#2D8CFF' }]}
        >
          <Ionicons name="videocam" size={18} color="#FFFFFF" />
          <MixedText style={styles.joinBtnText}>Join Zoom</MixedText>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.85}
          onPress={handleAddToCalendar}
          style={[styles.calendarBtn, { borderColor: colors.border, backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9' }]}
        >
          <Ionicons name="calendar-outline" size={18} color={colors.primary} />
          <MixedText style={[styles.calendarBtnText, { color: colors.text }]}>Add to Calendar</MixedText>
        </TouchableOpacity>
      </View>
    </Animated.View>
  );
}

export default function ZoomMeetingsSection() {
  const { colors, isDark, typography, hapticsEnabled } = useSettings();
  const [meetings, setMeetings] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [hiddenExpiredIds, setHiddenExpiredIds] = useState([]);
  const [viewerMeeting, setViewerMeeting] = useState(null);
  const [downloadingPoster, setDownloadingPoster] = useState(false);

  useEffect(() => {
    let mounted = true;

    const loadCached = async () => {
      try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        if (raw && mounted) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setMeetings(parsed);
        }
      } catch (e) {}
    };
    loadCached();

    const meetingsRef = ref(db, 'zoomMeetings');
    const unsub = onValue(
      meetingsRef,
      async (snapshot) => {
        if (!mounted) return;
        const val = snapshot.exists() ? snapshot.val() : {};
        const list = Object.entries(val || {})
          .filter(([id, item]) => !isHomeLayoutEntry(id, item))
          .map(([id, item]) => ({
            id,
            ...(item || {}),
          }));
        setMeetings(list);
        setNow(Date.now());

        const activeOnly = list.filter((m) => Number(m.endTime) > Date.now());
        await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(activeOnly)).catch(() => {});
        cleanupExpiredPosterCache(activeOnly.map((m) => m.id));
      },
      (err) => {
        console.warn('Zoom meetings fetch error:', err);
      }
    );

    const timer = setInterval(() => {
      setNow(Date.now());
    }, 15000);

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(Date.now());
    });

    return () => {
      mounted = false;
      unsub();
      clearInterval(timer);
      appStateSub.remove();
    };
  }, []);

  const visibleMeetings = useMemo(() => {
    return meetings
      .filter((m) => {
        if (!m || !m.endTime) return false;
        if (hiddenExpiredIds.includes(m.id)) return false;
        // Keep visible until fade-out finishes even right after passing endTime
        return Number(m.endTime) > now - 800;
      })
      .sort((a, b) => Number(a.startTime || 0) - Number(b.startTime || 0));
  }, [meetings, now, hiddenExpiredIds]);

  // Close poster modal automatically if that meeting expires while viewing
  useEffect(() => {
    if (viewerMeeting && now >= Number(viewerMeeting.endTime)) {
      setViewerMeeting(null);
    }
  }, [now, viewerMeeting]);

  const handleMeetingExpired = (id) => {
    setHiddenExpiredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    cleanupExpiredPosterCache(
      meetings.filter((m) => m.id !== id && Number(m.endTime) > Date.now()).map((m) => m.id)
    );
  };

  const ensurePosterLocalFile = async (meeting) => {
    const dirInfo = await FileSystem.getInfoAsync(POSTER_CACHE_DIR);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(POSTER_CACHE_DIR, { intermediates: true });
    }
    const localUri = `${POSTER_CACHE_DIR}poster_${meeting.id}_${Number(meeting.endTime)}.jpg`;
    const fileInfo = await FileSystem.getInfoAsync(localUri);
    if (fileInfo.exists) return localUri;
    const dl = await FileSystem.downloadAsync(meeting.posterUrl, localUri);
    return dl.uri;
  };

  const handleDownloadPoster = async () => {
    if (!viewerMeeting?.posterUrl || downloadingPoster) return;
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setDownloadingPoster(true);

    try {
      const localUri = await ensurePosterLocalFile(viewerMeeting);

      if (!isRunningInExpoGo()) {
        try {
          const MediaLibrary = require('expo-media-library');
          const perm = await MediaLibrary.requestPermissionsAsync(true, []);
          if (perm?.granted) {
            await MediaLibrary.Asset.create(localUri);
            Alert.alert('Saved to Gallery', 'Poster image has been saved to your phone gallery.');
            setDownloadingPoster(false);
            return;
          }
        } catch (mediaErr) {
          console.warn('MediaLibrary save fallback:', mediaErr);
        }
      }

      // Fallback (e.g., Expo Go or permission denied): open Share/Save sheet
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(localUri, {
          mimeType: 'image/jpeg',
          dialogTitle: 'Save Meeting Poster',
        });
      } else {
        Alert.alert('Permission Needed', 'Please allow photo library permission to save the poster.');
      }
    } catch (e) {
      console.warn('Poster download error:', e);
      Alert.alert('Download Failed', 'Could not download poster. Please check your internet.');
    } finally {
      setDownloadingPoster(false);
    }
  };

  const handleSharePoster = async () => {
    if (!viewerMeeting) return;
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      if (viewerMeeting.posterUrl && (await Sharing.isAvailableAsync())) {
        const localUri = await ensurePosterLocalFile(viewerMeeting);
        await Sharing.shareAsync(localUri, {
          dialogTitle: viewerMeeting.title || 'Ministry Zoom Meeting',
        });
      } else {
        await Share.share({
          message: `${viewerMeeting.title}\n${formatMeetingStartTime(viewerMeeting.startTime)}\n${viewerMeeting.zoomLink || ''}`,
        });
      }
    } catch (e) {}
  };

  return (
    <View style={styles.sectionContainer}>
      <View style={styles.sectionHeaderRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Ionicons name="videocam-outline" size={20} color={colors.primary} style={{ marginRight: 8 }} />
          <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>
            Zoom Meetings
          </MixedText>
        </View>
        {visibleMeetings.length > 1 && (
          <View style={[styles.countPill, { backgroundColor: colors.glow }]}>
            <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, fontWeight: 'bold' }}>
              {visibleMeetings.length}
            </MixedText>
          </View>
        )}
      </View>

      {visibleMeetings.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Ionicons name="calendar-clear-outline" size={26} color={colors.subtext} />
          <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold', marginTop: 8 }}>
            No Upcoming Zoom Meetings
          </MixedText>
          <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontFamily: 'Tamil003', marginTop: 3 }}>
            வரவிருக்கும் Zoom கூட்டங்கள் எதுவும் இல்லை
          </MixedText>
        </View>
      ) : (
        visibleMeetings.map((meeting) => (
          <MeetingCard
            key={meeting.id}
            meeting={meeting}
            now={now}
            colors={colors}
            isDark={isDark}
            typography={typography}
            hapticsEnabled={hapticsEnabled}
            onOpenPoster={setViewerMeeting}
            onExpired={handleMeetingExpired}
          />
        ))
      )}

      {/* Full-Screen Poster View + Download Modal */}
      <Modal
        visible={!!viewerMeeting}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setViewerMeeting(null)}
      >
        <View style={styles.viewerBackdrop}>
          <View style={styles.viewerTopBar}>
            <TouchableOpacity onPress={() => setViewerMeeting(null)} style={styles.viewerIconBtn}>
              <Ionicons name="close" size={26} color="#FFFFFF" />
            </TouchableOpacity>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <TouchableOpacity
                onPress={handleSharePoster}
                style={[styles.viewerActionBtn, { marginRight: 10 }]}
              >
                <Ionicons name="share-social-outline" size={20} color="#FFFFFF" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleDownloadPoster}
                disabled={downloadingPoster}
                style={[styles.viewerActionBtn, { backgroundColor: '#2D8CFF', paddingHorizontal: 14 }]}
              >
                {downloadingPoster ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="download-outline" size={19} color="#FFFFFF" />
                    <MixedText style={{ color: '#FFFFFF', fontWeight: 'bold', marginLeft: 6, fontSize: 13 }}>
                      Download
                    </MixedText>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.viewerImageCenter}
            maximumZoomScale={3}
            minimumZoomScale={1}
            centerContent
          >
            {!!viewerMeeting?.posterUrl && (
              <Image
                source={{ uri: viewerMeeting.posterUrl }}
                style={{ width: width - 16, height: height * 0.78 }}
                resizeMode="contain"
              />
            )}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionContainer: {
    marginTop: 6,
    marginBottom: 15,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
  },
  emptyCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 20,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  meetingCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  dateHighlightBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 0.4,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#30D158',
    marginRight: 6,
  },
  posterWrapper: {
    width: '100%',
    height: 215,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  posterImage: {
    width: '100%',
    height: '100%',
  },
  posterHintBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.68)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  posterHintText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: 'bold',
    marginLeft: 5,
  },
  credentialsBox: {
    marginTop: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  credRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  actionsRow: {
    flexDirection: 'row',
    marginTop: 14,
    gap: 10,
  },
  joinBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 14,
  },
  joinBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
    marginLeft: 8,
  },
  calendarBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
  },
  calendarBtnText: {
    fontWeight: 'bold',
    fontSize: 14,
    marginLeft: 7,
  },
  viewerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
  },
  viewerTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Platform.OS === 'ios' ? 54 : 40,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  viewerIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.14)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewerActionBtn: {
    height: 40,
    minWidth: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  viewerImageCenter: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 8,
  },
});
