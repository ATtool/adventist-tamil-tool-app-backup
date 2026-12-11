import MixedText from './MixedText.js';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  Modal,
  ScrollView,
  Pressable,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { useNavigation } from '@react-navigation/native';
import { useSettings } from '../context/SettingsContext';
import booksData from '../data/books.json';
import { querySync, getTableNameSync } from '../utils/DatabaseManager';
import { dbPath } from '../utils/dbPaths';

// Small in-memory LRU cache for chapter verses so Prev/Next is instant (0ms).
const CHAPTER_CACHE_LIMIT = 8;
const chapterVerseCache = new Map();

function getBookMeta(bookId) {
  return booksData.find((b) => b.id === bookId) || null;
}

async function resolveEnglishDbName(activeEnglishVersion) {
  const version = activeEnglishVersion || 'KJV';
  const candidate = `${version}.db`;
  if (candidate === 'KJV.db') return { dbName: 'KJV.db', version: 'KJV' };
  try {
    const info = await FileSystem.getInfoAsync(dbPath(candidate));
    if (info.exists && (info.size ?? 0) >= 5000) {
      return { dbName: candidate, version };
    }
  } catch (e) {}
  return { dbName: 'KJV.db', version: 'KJV' };
}

function loadChapterCached(bookId, chapter, enDbName) {
  const key = `${enDbName}:${bookId}:${chapter}`;
  const cached = chapterVerseCache.get(key);
  if (cached) {
    chapterVerseCache.delete(key);
    chapterVerseCache.set(key, cached);
    return cached;
  }

  const taMap = new Map();
  const enMap = new Map();
  let maxVerse = 0;

  try {
    const taTable = getTableNameSync('TAMIL.db');
    const taRows =
      querySync(
        'TAMIL.db',
        `SELECT verse, text FROM "${taTable}" WHERE book_id = ? AND chapter = ? ORDER BY verse ASC`,
        [bookId, chapter]
      ) || [];
    for (const r of taRows) {
      taMap.set(r.verse, r.text);
      if (r.verse > maxVerse) maxVerse = r.verse;
    }
  } catch (e) {}

  try {
    const enTable = getTableNameSync(enDbName);
    const enRows =
      querySync(
        enDbName,
        `SELECT verse, text FROM "${enTable}" WHERE book_id = ? AND chapter = ? ORDER BY verse ASC`,
        [bookId, chapter]
      ) || [];
    for (const r of enRows) {
      enMap.set(r.verse, r.text);
      if (r.verse > maxVerse) maxVerse = r.verse;
    }
  } catch (e) {}

  const entry = { taMap, enMap, maxVerse };
  chapterVerseCache.set(key, entry);
  while (chapterVerseCache.size > CHAPTER_CACHE_LIMIT) {
    chapterVerseCache.delete(chapterVerseCache.keys().next().value);
  }
  return entry;
}

function getBookChapterCount(bookId, enDbName) {
  try {
    const taTable = getTableNameSync('TAMIL.db');
    const res = querySync('TAMIL.db', `SELECT MAX(chapter) as maxCh FROM "${taTable}" WHERE book_id = ?`, [bookId]);
    if (res?.[0]?.maxCh) return res[0].maxCh;
  } catch (e) {}
  try {
    const enTable = getTableNameSync(enDbName);
    const res = querySync(enDbName, `SELECT MAX(chapter) as maxCh FROM "${enTable}" WHERE book_id = ?`, [bookId]);
    if (res?.[0]?.maxCh) return res[0].maxCh;
  } catch (e) {}
  return 1;
}

export default function VersePopupModal({
  visible,
  bookId,
  chapter,
  verse,
  endVerse = null,
  fallbackRef = '',
  accentColors,
  useModal = true,
  onOpenBible,
  onClose,
}) {
  const navigation = useNavigation();
  const { colors, isDark, appFontSize, typography, hapticsEnabled, activeEnglishVersion } = useSettings();

  const [loc, setLoc] = useState({ bookId: null, chapter: 1, verse: 1, endVerse: null });
  const [verseContent, setVerseContent] = useState({
    taList: [],
    enList: [],
    enVersion: activeEnglishVersion || 'KJV',
    loading: false,
    notFound: false,
  });

  const resolvedEnRef = useRef({ dbName: 'KJV.db', version: 'KJV' });
  const scrollRef = useRef(null);

  const loadVerseAt = useCallback(
    async (bId, ch, v, endV = null) => {
      if (!bId || !ch || !v) {
        setVerseContent({
          taList: [],
          enList: [],
          enVersion: activeEnglishVersion || 'KJV',
          loading: false,
          notFound: true,
        });
        return;
      }

      const { dbName, version } = await resolveEnglishDbName(activeEnglishVersion);
      resolvedEnRef.current = { dbName, version };

      const { taMap, enMap } = loadChapterCached(bId, ch, dbName);

      const startV = v;
      const lastV = endV && endV > startV ? Math.min(endV, startV + 15) : startV;
      const taList = [];
      const enList = [];

      for (let i = startV; i <= lastV; i++) {
        const taText = taMap.get(i);
        const enText = enMap.get(i);
        if (taText) taList.push({ verse: i, text: taText });
        if (enText) enList.push({ verse: i, text: enText });
      }

      setVerseContent({
        taList,
        enList,
        enVersion: version,
        loading: false,
        notFound: taList.length === 0 && enList.length === 0,
      });
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    },
    [activeEnglishVersion]
  );

  useEffect(() => {
    if (!visible) return;
    const nextLoc = {
      bookId: bookId || null,
      chapter: chapter || 1,
      verse: verse || 1,
      endVerse: endVerse || null,
    };
    setLoc(nextLoc);
    loadVerseAt(nextLoc.bookId, nextLoc.chapter, nextLoc.verse, nextLoc.endVerse);
  }, [visible, bookId, chapter, verse, endVerse, loadVerseAt]);

  const navigateVerse = useCallback(
    (direction) => {
      if (!loc.bookId) return;
      if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

      const enDbName = resolvedEnRef.current.dbName;
      let nextBook = loc.bookId;
      let nextChap = loc.chapter;
      let nextVerse = loc.verse + direction;

      if (direction > 0) {
        const currentData = loadChapterCached(nextBook, nextChap, enDbName);
        if (currentData.maxVerse > 0 && nextVerse > currentData.maxVerse) {
          const maxCh = getBookChapterCount(nextBook, enDbName);
          if (nextChap < maxCh) {
            nextChap += 1;
            nextVerse = 1;
          } else if (nextBook < 66) {
            nextBook += 1;
            nextChap = 1;
            nextVerse = 1;
          } else {
            return;
          }
        }
      } else {
        if (nextVerse < 1) {
          if (nextChap > 1) {
            nextChap -= 1;
            const prevData = loadChapterCached(nextBook, nextChap, enDbName);
            nextVerse = prevData.maxVerse || 1;
          } else if (nextBook > 1) {
            nextBook -= 1;
            nextChap = getBookChapterCount(nextBook, enDbName);
            const prevData = loadChapterCached(nextBook, nextChap, enDbName);
            nextVerse = prevData.maxVerse || 1;
          } else {
            return;
          }
        }
      }

      setLoc({ bookId: nextBook, chapter: nextChap, verse: nextVerse, endVerse: null });
      loadVerseAt(nextBook, nextChap, nextVerse, null);
    },
    [loc, hapticsEnabled, loadVerseAt]
  );

  const handleOpenBible = useCallback(() => {
    if (!loc.bookId) return;
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const targetBookId = loc.bookId;
    const targetChapter = loc.chapter;
    const targetVerse = loc.verse;
    if (onOpenBible) onOpenBible();
    if (onClose) onClose();
    navigation.navigate('MainTabs', {
      screen: 'Bible',
      params: {
        targetBookId,
        targetChapter,
        targetVerse,
        jumpTimestamp: Date.now(),
      },
    });
  }, [loc, hapticsEnabled, onOpenBible, onClose, navigation]);

  if (!visible) return null;

  const bookMeta = loc.bookId ? getBookMeta(loc.bookId) : null;
  const verseRangeLabel =
    loc.endVerse && loc.endVerse > loc.verse ? `${loc.verse}-${loc.endVerse}` : `${loc.verse}`;
  const headerTitle = bookMeta
    ? `${bookMeta.name_ta} · ${bookMeta.name_en} ${loc.chapter}:${verseRangeLabel}`
    : fallbackRef || 'Bible Verse';

  const canGoPrev = !!loc.bookId && !(loc.bookId === 1 && loc.chapter === 1 && loc.verse <= 1);
  const canGoNext = !!loc.bookId && !(loc.bookId === 66 && loc.chapter === 22 && loc.verse >= 21);

  const gradientColors = accentColors && accentColors.length >= 2
    ? accentColors
    : isDark
      ? ['#0F4C81', '#0099CC']
      : [colors.primary, '#2471C8'];

  const surface = colors.cardSolid || (isDark ? '#12161E' : '#FFFFFF');
  const navAccent = colors.primary;
  const taFontSize = Math.max(appFontSize, 16);
  const enFontSize = appFontSize;

  const content = (
    <View style={styles.modalOverlay}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.verseCard, { borderColor: colors.border, backgroundColor: surface }]}>
        <LinearGradient
          colors={gradientColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.verseCardTop}
        >
          <View style={{ flex: 1, paddingRight: 10 }}>
            <MixedText
              style={[styles.verseRefLabel, { fontSize: typography.title.fontSize }]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {headerTitle}
            </MixedText>
            <MixedText style={styles.versionSubLabel} numberOfLines={1}>
              தமிழ் & {verseContent.enVersion}
            </MixedText>
          </View>
          <TouchableOpacity
            onPress={onClose}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={styles.closeIconBtn}
          >
            <Ionicons name="close" size={20} color="#fff" />
          </TouchableOpacity>
        </LinearGradient>

        <ScrollView
          ref={scrollRef}
          style={{ maxHeight: 370 }}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20 }}
        >
          {verseContent.loading ? (
            <View style={{ paddingVertical: 24, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : verseContent.notFound ? (
            <MixedText style={{ color: colors.subtext, fontSize: appFontSize, textAlign: 'center', paddingVertical: 16 }}>
              Verse text could not be found.
            </MixedText>
          ) : (
            <View>
              {verseContent.taList.length > 0 ? (
                <View style={{ marginBottom: verseContent.enList.length > 0 ? 14 : 0 }}>
                  {verseContent.taList.map((item) => (
                    <MixedText
                      key={`ta-${item.verse}`}
                      style={{
                        color: colors.text,
                        fontSize: taFontSize,
                        lineHeight: taFontSize * 1.75,
                        fontFamily: 'Tamil003',
                        marginBottom: verseContent.taList.length > 1 ? 6 : 0,
                      }}
                    >
                      {verseContent.taList.length > 1 ? `[${item.verse}] ` : ''}
                      {item.text}
                    </MixedText>
                  ))}
                </View>
              ) : (
                <MixedText style={{ color: colors.subtext, fontSize: appFontSize, marginBottom: 14 }}>
                  Tamil verse not found.
                </MixedText>
              )}

              {verseContent.taList.length > 0 && verseContent.enList.length > 0 && (
                <View style={[styles.langDivider, { backgroundColor: colors.border }]} />
              )}

              {verseContent.enList.length > 0 ? (
                <View>
                  {verseContent.enList.map((item) => (
                    <MixedText
                      key={`en-${item.verse}`}
                      style={{
                        color: isDark ? '#D1D5DB' : '#334155',
                        fontSize: enFontSize,
                        lineHeight: enFontSize * 1.68,
                        fontStyle: 'italic',
                        marginBottom: verseContent.enList.length > 1 ? 6 : 0,
                      }}
                    >
                      {verseContent.enList.length > 1 ? `[${item.verse}] ` : ''}
                      {item.text}
                    </MixedText>
                  ))}
                </View>
              ) : (
                <MixedText style={{ color: colors.subtext, fontSize: enFontSize, fontStyle: 'italic' }}>
                  English verse not found.
                </MixedText>
              )}
            </View>
          )}
        </ScrollView>

        <View style={[styles.footerRow, { borderTopColor: colors.border }]}>
          <Pressable
            disabled={!canGoPrev}
            onPress={() => navigateVerse(-1)}
            hitSlop={12}
            style={({ pressed }) => [
              styles.navCircleBtn,
              { backgroundColor: surface, borderColor: colors.border },
              pressed && canGoPrev && styles.navBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Previous verse"
          >
            <Ionicons
              name="chevron-back"
              size={21}
              color={canGoPrev ? navAccent : colors.subtext}
            />
          </Pressable>

          <Pressable
            disabled={!loc.bookId}
            onPress={handleOpenBible}
            hitSlop={10}
            style={({ pressed }) => [
              styles.openBibleBtn,
              {
                backgroundColor: loc.bookId ? colors.primary : colors.border,
              },
              pressed && loc.bookId && styles.navBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Open Bible"
          >
            <Ionicons
              name="book-outline"
              size={16}
              color={isDark ? '#000000' : '#FFFFFF'}
              style={{ marginRight: 6 }}
            />
            <MixedText
              style={{
                color: isDark ? '#000000' : '#FFFFFF',
                fontWeight: '700',
                fontSize: typography.subtext.fontSize,
              }}
            >
              Open Bible
            </MixedText>
          </Pressable>

          <Pressable
            disabled={!canGoNext}
            onPress={() => navigateVerse(1)}
            hitSlop={12}
            style={({ pressed }) => [
              styles.navCircleBtn,
              { backgroundColor: surface, borderColor: colors.border },
              pressed && canGoNext && styles.navBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Next verse"
          >
            <Ionicons
              name="chevron-forward"
              size={21}
              color={canGoNext ? navAccent : colors.subtext}
            />
          </Pressable>
        </View>
      </View>
    </View>
  );

  if (!useModal) {
    return (
      <View style={[StyleSheet.absoluteFill, { zIndex: 9999 }]}>
        {content}
      </View>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={true}
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#000000',
    padding: 20,
  },
  verseCard: {
    width: '100%',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  verseCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  verseRefLabel: {
    color: '#fff',
    fontWeight: '700',
  },
  versionSubLabel: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  closeIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.22)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  langDivider: {
    height: StyleSheet.hairlineWidth,
    marginBottom: 14,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  navCircleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.16,
        shadowRadius: 7,
      },
      android: { elevation: 4 },
    }),
  },
  openBibleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    height: 40,
    borderRadius: 20,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.16,
        shadowRadius: 7,
      },
      android: { elevation: 4 },
    }),
  },
  navBtnPressed: {
    transform: [{ scale: 0.92 }],
  },
});
