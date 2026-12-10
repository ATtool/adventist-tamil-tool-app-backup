import MixedText from './MixedText';
import { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Image,
  Animated,
  Linking,
  Alert,
  AppState,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { ref, onValue } from 'firebase/database';
import { db } from '../../firebaseSetup';
import { useSettings } from '../context/SettingsContext';
import { detectVideoPlatform, getInstantThumbnailFromUrl } from '../utils/videoLinkHelper';

const CACHE_KEY = '@social_videos_cache';

function VideoCard({ video, now, colors, isDark, typography, hapticsEnabled, onExpired }) {
  const opacityAnim = useRef(new Animated.Value(1)).current;
  const fadingOutRef = useRef(false);

  const isExpired = now >= Number(video.endTime);
  const platform = detectVideoPlatform(video.link);
  const thumbUri = video.thumbnailUrl || getInstantThumbnailFromUrl(video.link);
  const isPlaylist =
    video.mediaType === 'playlist' || platform.key === 'youtube_playlist';

  useEffect(() => {
    if (isExpired && !fadingOutRef.current) {
      fadingOutRef.current = true;
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: 600,
        useNativeDriver: true,
      }).start(() => {
        if (onExpired) onExpired(video.id);
      });
    }
  }, [isExpired, video.id, onExpired, opacityAnim]);

  const handleOpenVideo = async () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const url = String(video.link || '').trim();
    if (!url) {
      Alert.alert('Link Unavailable', 'Video link is missing.');
      return;
    }
    const normalizedUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    try {
      await Linking.openURL(normalizedUrl);
    } catch (e) {
      Alert.alert('Cannot Open Link', 'Could not open this video link on your device.');
    }
  };

  return (
    <Animated.View
      style={[
        styles.videoCard,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          opacity: opacityAnim,
        },
      ]}
    >
      {/* Top Platform & Playlist Badges */}
      <View style={styles.badgeRow}>
        <View style={[styles.platformBadge, { backgroundColor: `${platform.color}1F` }]}>
          <Ionicons name={platform.icon} size={14} color={platform.color} style={{ marginRight: 5 }} />
          <MixedText style={[styles.platformText, { color: platform.color }]}>
            {platform.label.toUpperCase()}
          </MixedText>
        </View>

        {isPlaylist && (
          <View style={[styles.playlistBadge, { backgroundColor: colors.glow }]}>
            <Ionicons name="albums-outline" size={12} color={colors.primary} style={{ marginRight: 4 }} />
            <MixedText style={{ color: colors.primary, fontSize: 11, fontWeight: 'bold' }}>
              PLAYLIST
            </MixedText>
          </View>
        )}
      </View>

      {/* Thumbnail (Click to Jump to YouTube / Social Media / Browser) */}
      <TouchableOpacity
        activeOpacity={0.88}
        onPress={handleOpenVideo}
        style={[
          styles.thumbWrapper,
          { backgroundColor: isDark ? '#0B121C' : '#E2E8F0', borderColor: colors.border },
        ]}
      >
        {thumbUri ? (
          <>
            <Image
              source={{ uri: thumbUri }}
              style={StyleSheet.absoluteFillObject}
              resizeMode="cover"
              blurRadius={20}
            />
            <View
              style={[
                StyleSheet.absoluteFillObject,
                { backgroundColor: isDark ? 'rgba(0,0,0,0.40)' : 'rgba(255,255,255,0.22)' },
              ]}
            />
            <Image
              source={{ uri: thumbUri }}
              style={styles.thumbImage}
              resizeMode="contain"
            />
          </>
        ) : (
          <View style={styles.fallbackThumb}>
            <Ionicons name={platform.icon} size={46} color={platform.color} />
          </View>
        )}

        <View style={styles.playOverlayCircle}>
          <Ionicons name="play" size={26} color="#FFFFFF" style={{ marginLeft: 3 }} />
        </View>
      </TouchableOpacity>

      {/* Title & Creator Name */}
      <MixedText
        style={{
          color: colors.text,
          fontSize: typography.h2.fontSize,
          fontWeight: 'bold',
          marginTop: 12,
        }}
      >
        {video.title}
      </MixedText>

      {!!video.creatorName && (
        <View style={styles.creatorRow}>
          <Ionicons name="person-circle-outline" size={16} color={colors.primary} style={{ marginRight: 6 }} />
          <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, fontWeight: '600' }}>
            {video.creatorName}
          </MixedText>
        </View>
      )}

      {/* Watch Button */}
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={handleOpenVideo}
        style={[styles.watchBtn, { backgroundColor: platform.color === '#FF0000' ? '#E11D48' : platform.color }]}
      >
        <Ionicons name={platform.icon} size={18} color="#FFFFFF" />
        <MixedText style={styles.watchBtnText}>
          {isPlaylist ? 'Watch Playlist' : 'Watch Video'}
        </MixedText>
        <Ionicons name="open-outline" size={16} color="#FFFFFF" style={{ marginLeft: 6 }} />
      </TouchableOpacity>
    </Animated.View>
  );
}

function PromotionCard({ colors, isDark, typography, hapticsEnabled, onContact }) {
  const [expanded, setExpanded] = useState(false);
  const [detailsHeight, setDetailsHeight] = useState(0);
  const progress = useRef(new Animated.Value(0)).current;

  const toggleExpanded = () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const next = !expanded;
    setExpanded(next);
    Animated.spring(progress, {
      toValue: next ? 1 : 0,
      friction: 9,
      tension: 75,
      useNativeDriver: false,
    }).start();
  };

  const animatedHeight = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(detailsHeight, 1)],
  });
  const animatedOpacity = progress.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [0, 0, 1],
  });
  const animatedTranslateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-10, 0],
  });
  const chevronRotation = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });

  return (
    <View
      style={[
        styles.promoCard,
        {
          backgroundColor: isDark ? 'rgba(0, 240, 255, 0.06)' : 'rgba(0, 119, 230, 0.06)',
          borderColor: isDark ? 'rgba(0, 240, 255, 0.25)' : 'rgba(0, 119, 230, 0.22)',
        },
      ]}
    >
      <TouchableOpacity
        style={styles.promoHeaderRow}
        onPress={toggleExpanded}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={
          expanded ? 'Hide free promotion details' : 'Show free promotion details'
        }
      >
        <Ionicons name="sparkles-outline" size={17} color={colors.primary} style={{ marginRight: 7 }} />
        <MixedText
          numberOfLines={1}
          style={[styles.promoTitle, { color: colors.primary, fontSize: typography.subtext.fontSize, fontWeight: 'bold' }]}
        >
          100% Free Christian Ministry Promotion
        </MixedText>
        <View style={[styles.promoReadMore, { backgroundColor: colors.glow }]}>
          <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, fontWeight: 'bold' }}>
            {expanded ? 'Show Less' : 'Read More'}
          </MixedText>
          <Animated.View style={{ transform: [{ rotate: chevronRotation }], marginLeft: 3 }}>
            <Ionicons name="chevron-down" size={13} color={colors.primary} />
          </Animated.View>
        </View>
      </TouchableOpacity>

      <Animated.View
        pointerEvents={expanded ? 'auto' : 'none'}
        style={{
          maxHeight: animatedHeight,
          opacity: animatedOpacity,
          overflow: 'hidden',
        }}
      >
        <Animated.View
          onLayout={(e) => setDetailsHeight(e.nativeEvent.layout.height)}
          style={{ transform: [{ translateY: animatedTranslateY }] }}
        >
          <MixedText
            style={{
              color: colors.subtext,
              fontSize: typography.subtext.fontSize,
              lineHeight: typography.subtext.fontSize + 6,
              marginTop: 8,
              textAlign: 'center',
            }}
          >
            Would you like to share your Christian Zoom meetings, gospel messages, or ministry videos here at zero cost? Every Christian promotion is completely free!{' '}
            <MixedText
              onPress={onContact}
              style={{
                color: colors.primary,
                fontWeight: 'bold',
                textDecorationLine: 'underline',
              }}
            >
              Contact Us
            </MixedText>
          </MixedText>

          <MixedText
            style={{
              color: colors.subtext,
              fontSize: typography.caption.fontSize + 1,
              fontFamily: 'Tamil003',
              marginTop: 6,
              textAlign: 'center',
              lineHeight: typography.caption.fontSize + 8,
            }}
          >
            கிறிஸ்தவ Zoom கூட்டங்கள் மற்றும் நற்செய்தி வீடியோக்களை எந்தக் கட்டணமும் இன்றி இலவசமாகப் பகிர{' '}
            <MixedText
              onPress={onContact}
              style={{
                color: colors.primary,
                fontFamily: 'Tamil003',
                textDecorationLine: 'underline',
              }}
            >
              எங்களைத் தொடர்பு கொள்ளவும்
            </MixedText>
          </MixedText>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

export default function VideoPromotionsSection() {
  const { colors, isDark, typography, hapticsEnabled } = useSettings();
  const [videos, setVideos] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [hiddenExpiredIds, setHiddenExpiredIds] = useState([]);

  useEffect(() => {
    let mounted = true;

    AsyncStorage.getItem(CACHE_KEY)
      .then((raw) => {
        if (raw && mounted) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setVideos(parsed);
        }
      })
      .catch(() => {});

    const videosRef = ref(db, 'socialVideos');
    const unsub = onValue(
      videosRef,
      async (snapshot) => {
        if (!mounted) return;
        const val = snapshot.exists() ? snapshot.val() : {};
        const list = Object.entries(val || {}).map(([id, item]) => ({
          id,
          ...(item || {}),
        }));
        setVideos(list);
        setNow(Date.now());

        const activeOnly = list.filter((v) => Number(v.endTime) > Date.now());
        await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(activeOnly)).catch(() => {});
      },
      (err) => {
        console.warn('Social videos fetch error:', err);
      }
    );

    const timer = setInterval(() => setNow(Date.now()), 15000);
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

  const visibleVideos = useMemo(() => {
    return videos
      .filter((v) => {
        if (!v || !v.endTime) return false;
        if (hiddenExpiredIds.includes(v.id)) return false;
        return Number(v.endTime) > now - 800;
      })
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  }, [videos, now, hiddenExpiredIds]);

  const handleVideoExpired = (id) => {
    setHiddenExpiredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const handleContactPromotion = () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const mailUrl =
      'mailto:adventisttamiltool@gmail.com?subject=' +
      encodeURIComponent('Free Christian Zoom Meeting / Video Promotion Request');
    Linking.openURL(mailUrl).catch(() =>
      Alert.alert('Email App Unavailable', 'Please open your email app to contact the ministry team.')
    );
  };

  return (
    <View style={styles.sectionContainer}>
      <View style={styles.sectionHeaderRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Ionicons name="play-circle-outline" size={21} color={colors.primary} style={{ marginRight: 8 }} />
          <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>
            Watch Videos
          </MixedText>
        </View>
        {visibleVideos.length > 1 && (
          <View style={[styles.countPill, { backgroundColor: colors.glow }]}>
            <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, fontWeight: 'bold' }}>
              {visibleVideos.length}
            </MixedText>
          </View>
        )}
      </View>

      {visibleVideos.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Ionicons name="film-outline" size={26} color={colors.subtext} />
          <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold', marginTop: 8 }}>
            No Featured Videos Right Now
          </MixedText>
          <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontFamily: 'Tamil003', marginTop: 3 }}>
            தற்போது வீடியோக்கள் எதுவும் இல்லை
          </MixedText>
        </View>
      ) : (
        visibleVideos.map((video) => (
          <VideoCard
            key={video.id}
            video={video}
            now={now}
            colors={colors}
            isDark={isDark}
            typography={typography}
            hapticsEnabled={hapticsEnabled}
            onExpired={handleVideoExpired}
          />
        ))
      )}

      {/* Free Christian Promotion Note (collapsed by default, expands with animation) */}
      <PromotionCard
        colors={colors}
        isDark={isDark}
        typography={typography}
        hapticsEnabled={hapticsEnabled}
        onContact={handleContactPromotion}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sectionContainer: {
    marginTop: 4,
    marginBottom: 20,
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
    paddingVertical: 18,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  videoCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  platformBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  platformText: {
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 0.4,
  },
  playlistBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
  },
  thumbWrapper: {
    width: '100%',
    height: 205,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  fallbackThumb: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  playOverlayCircle: {
    position: 'absolute',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(0,0,0,0.68)',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },
  watchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 14,
    marginTop: 14,
  },
  watchBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
    marginLeft: 8,
  },
  promoCard: {
    marginTop: 6,
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  promoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  promoTitle: {
    flex: 1,
    flexShrink: 1,
  },
  promoReadMore: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    marginLeft: 8,
  },
});
