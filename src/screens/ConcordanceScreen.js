import MixedText from '../components/MixedText.js';
import { useState, useEffect, useRef, useMemo, useCallback, memo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList, Modal, ScrollView,
  TextInput, ActivityIndicator, Alert, Platform, Animated,
  PanResponder
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSettings } from '../context/SettingsContext';
import { useDownloads } from '../context/DownloadContext';
import { getInputFontFamily } from '../theme/fontUtils';
import booksData from '../data/books.json';
import BiblePickers from '../components/bible/BiblePickers';
import VersePopupModal from '../components/VersePopupModal';
import { ensureDbDirectory } from '../utils/dbPaths';
import {
  CONCORDANCE_DB_PATH,
  CONCORDANCE_MIN_BYTES,
  closeConcordanceDb,
  getConcordanceDb,
  getChapterVerses,
  getMaxVerse,
  getStrongsEntry,
  getVersesForRefs,
  searchConcordance,
  searchByLetter,
} from '../utils/ConcordanceDb';

const DB_PATH = CONCORDANCE_DB_PATH;
const DOWNLOAD_URL = 'https://drive.google.com/uc?export=download&id=1mdYSmnLkdSg7izEKDlfGLc25FZOLRJmx';

const STRONGS_TAG_SPLIT_REGEX = /<([HG]\d+)>/;
const HTML_TAG_REGEX = /<\/?(em|i|b|div|p|br)[^>]*>/gi;

// Array of short English book names
const SHORT_BOOKS = ["Gen","Exo","Lev","Num","Deut","Josh","Judg","Ruth","1Sam","2Sam","1Kgs","2Kgs","1Chron","2Chron","Ezra","Neh","Esth","Job","Ps","Prov","Eccles","Song","Isa","Jer","Lam","Ezek","Dan","Hos","Joel","Amos","Obad","Jonah","Mic","Nah","Hab","Zeph","Hag","Zech","Mal","Matt","Mark","Luke","John","Acts","Rom","1Cor","2Cor","Gal","Eph","Phil","Col","1Thess","2Thess","1Tim","2Tim","Titus","Philem","Heb","Jas","1Pet","2Pet","1John","2John","3John","Jude","Rev"];

// Helper function to get the correct name based on language
const getBookName = (bookId, language) => {
  const id = parseInt(bookId, 10);
  const book = booksData.find(b => b.id === id);
  if (!book) return bookId;
  if (language === 'tamil') return book.name_ta;
  return SHORT_BOOKS[id - 1] || book.name_en;
};

const parseRefsString = (refsStr) => {
  if (!refsStr) return [];
  try {
    const str = String(refsStr).trim();
    if (str.startsWith('[')) {
      const parsed = JSON.parse(str);
      return Array.isArray(parsed) ? parsed : [];
    }
    const groups = str.split(',').map(s => s.trim()).filter(Boolean);
    return groups.map(g => {
      const parts = g.split(';');
      return parts.length === 3
        ? { b: parseInt(parts[0]), c: parseInt(parts[1]), v: parseInt(parts[2]) }
        : null;
    }).filter(r => r && !isNaN(r.b));
  } catch (e) { return []; }
};

// ─── Verse row ────────────────────────────────────────────────────────────────
// Rendered as one <Text> paragraph with inline tappable Strong's tags. The old
// version created a TouchableOpacity + MixedText for every tag inside a flex
// row, which produced thousands of native views per chapter (and OOM-crashed
// low-RAM phones). Nested <Text> nodes are far lighter and let the verse wrap
// naturally.
const VerseRow = memo(function VerseRow({
  item,
  isHighlighted,
  colors,
  captionSize,
  verseSize,
  verseLineHeight,
  verseSpacing,
  onTagPress,
}) {
  const segments = useMemo(() => {
    const cleanText = (item.tagged_text || '').replace(HTML_TAG_REGEX, '');
    const parts = cleanText.split(STRONGS_TAG_SPLIT_REGEX);
    const result = [];
    for (let i = 0; i < parts.length; i += 1) {
      if (!parts[i]) continue;
      result.push({ text: parts[i], isTag: i % 2 === 1 });
    }
    return result;
  }, [item.tagged_text]);

  const textStyle = useMemo(() => ({
    color: colors.text,
    fontSize: verseSize,
    lineHeight: verseLineHeight,
    letterSpacing: verseSpacing,
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
  }), [colors.text, verseSize, verseLineHeight, verseSpacing]);

  const tagStyle = useMemo(() => ({
    color: colors.primary,
    fontSize: captionSize,
    fontWeight: '700',
  }), [colors.primary, captionSize]);

  return (
    <View style={[styles.verseContainer, isHighlighted && styles.verseHighlighted]}>
      <View style={[styles.verseNumBubble, { backgroundColor: colors.glow, borderColor: colors.primary }]}>
        <MixedText style={{ color: colors.primary, fontWeight: '700', fontSize: captionSize }}>
          {item.verse}
        </MixedText>
      </View>
      <MixedText style={[styles.verseBody, textStyle]}>
        {segments.map((segment, index) => (
          segment.isTag ? (
            <Text
              key={`tag-${index}`}
              style={tagStyle}
              onPress={() => onTagPress(segment.text)}
              suppressHighlighting
            >
              {segment.text}
            </Text>
          ) : segment.text
        ))}
      </MixedText>
    </View>
  );
});

export default function ConcordanceScreen({ navigation, route }) {
  const {
    colors, isDark, appFontSize, typography,
    bibleFontSize: globalBibleFontSize,
    bibleLineHeight: globalBibleLineHeight,
    bibleLetterSpacing: globalBibleLetterSpacing,
    hapticsEnabled, resolvedFonts
  } = useSettings();

  const {
    tasks,
    startDownload,
    cancelDownload,
    clearTaskError,
  } = useDownloads();

  const [verseSize, setVerseSize] = useState(globalBibleFontSize || 20);
  const [verseLineHeight, setVerseLineHeight] = useState(globalBibleLineHeight || 32);
  const [verseSpacing, setVerseSpacing] = useState(globalBibleLetterSpacing || 0);
  const [sheetFontSize, setSheetFontSize] = useState(18);

  const [isEngineDownloaded, setIsEngineDownloaded] = useState(false);
  const [isCheckingEngine, setIsCheckingEngine] = useState(true);
  const [engineError, setEngineError] = useState('');

  const concordanceTask = tasks.concordance;
  const isDownloading =
    concordanceTask?.status === 'queued' ||
    concordanceTask?.status === 'downloading' ||
    concordanceTask?.status === 'verifying';
  const downloadProgress = concordanceTask?.progress || 0;

  const isMountedRef = useRef(true); // Tracks whether this screen instance is still mounted
  const loadSeqRef = useRef(0); // Discards stale chapter responses
  const searchSeqRef = useRef(0); // Discards stale search responses
  const sheetSeqRef = useRef(0); // Discards stale Strong's sheet responses
  const openStrongsSheetRef = useRef(null);

  const [hasLoadedState, setHasLoadedState] = useState(false);
  const [activeBookId, setActiveBookId] = useState(1);
  const [activeChapter, setActiveChapter] = useState(1);
  const [verses, setVerses] = useState([]);
  const [isLoadingVerses, setIsLoadingVerses] = useState(false);
  const [highlightedVerse, setHighlightedVerse] = useState(null);
  const flatListRef = useRef(null);
  const pendingJumpVerseRef = useRef(null);
  const scrollAttemptRef = useRef({ index: -1, attempts: 0 }); // Far-jump retries
  const scrollOffsetRef = useRef(0); // Last known list offset (for far jumps)

  const [showTypography, setShowTypography] = useState(false);
  const [showSearch, setShowSearch] = useState(false);

  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerStep, setPickerStep] = useState('book');
  const [selectedTestament, setSelectedTestament] = useState('OT');
  const [pickerVerses, setPickerVerses] = useState([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedLetter, setSelectedLetter] = useState(null);
  const [browseWords, setBrowseWords] = useState([]);

  const [showBottomSheet, setShowBottomSheet] = useState(false);
  const [versePopup, setVersePopup] = useState(null);
  const [selectedStrongId, setSelectedStrongId] = useState(null);
  const [strongsData, setStrongsData] = useState(null);
  const [strongsRawRefs, setStrongsRawRefs] = useState('');
  const [strongsVerses, setStrongsVerses] = useState([]);
  const [isLoadingSheet, setIsLoadingSheet] = useState(false);

  // Auto-Jump Logic when routed from BibleScreen
  useEffect(() => {
    if (!route?.params?.jumpTimestamp || !isEngineDownloaded) return;
    const { targetBookId, targetChapter, targetVerse } = route.params;
    pendingJumpVerseRef.current = targetVerse;
    setActiveBookId(targetBookId);
    setActiveChapter(targetChapter);
    // If this chapter is already on screen the state change above is a no-op,
    // so load it explicitly — the cached path still resolves the pending jump.
    loadVerses(targetBookId, targetChapter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route?.params?.jumpTimestamp, isEngineDownloaded]);

  // ── Swipe-down-to-close for the Strong's bottom sheet ──
  const sheetPanY = useRef(new Animated.Value(0)).current;

  const closeBottomSheet = () => {
    setVersePopup(null);
    Animated.timing(sheetPanY, {
      toValue: 900,
      duration: 200,
      useNativeDriver: false,
    }).start(() => {
      setShowBottomSheet(false);
    });
  };

  const sheetPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_evt, gestureState) =>
        Math.abs(gestureState.dy) > 6 && Math.abs(gestureState.dy) > Math.abs(gestureState.dx),
      onPanResponderMove: (_evt, gestureState) => {
        if (gestureState.dy > 0) sheetPanY.setValue(gestureState.dy);
      },
      onPanResponderRelease: (_evt, gestureState) => {
        if (gestureState.dy > 120 || gestureState.vy > 0.9) {
          closeBottomSheet();
        } else {
          Animated.spring(sheetPanY, {
            toValue: 0,
            useNativeDriver: false,
            bounciness: 4,
          }).start();
        }
      },
    })
  ).current;

  useEffect(() => {
    if (showBottomSheet) sheetPanY.setValue(0);
  }, [showBottomSheet]);

  useEffect(() => {
    // Effects can run twice in development (StrictMode); make sure the flag is
    // restored after the first cleanup.
    isMountedRef.current = true;
    const initApp = async () => {
      try {
        const savedLoc = await AsyncStorage.getItem('@concordance_last_loc');
        // Ignore saved location if we are jumping from a specific Bible verse safely
        if (savedLoc && !route?.params?.jumpTimestamp) {
          const { b, c } = JSON.parse(savedLoc);
          setActiveBookId(b);
          setActiveChapter(c);
        }
      } catch (e) {}
      if (!isMountedRef.current) return;
      setHasLoadedState(true);
      await checkEngineInstallation();
      loadTypographySettings();
    };
    initApp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      // Cheap file stat: detects a delete from Settings and re-opens the shared
      // connection if it was never confirmed. Opening is cached, so this does
      // not add work on every focus.
      checkEngineInstallation();
    });
    return unsubscribe;
  }, [navigation]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      // Do NOT close the shared connection here. Closing while an async query
      // is still stepping is what used to crash the native SQLite module.
    };
  }, []);

  useEffect(() => {
    if (!hasLoadedState) return;
    AsyncStorage.setItem('@concordance_last_loc', JSON.stringify({ b: activeBookId, c: activeChapter })).catch(() => {});
    if (isEngineDownloaded) loadVerses(activeBookId, activeChapter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBookId, activeChapter, hasLoadedState, isEngineDownloaded]);

  const triggerHaptic = (style = Haptics.ImpactFeedbackStyle.Medium) => {
    if (hapticsEnabled) Haptics.impactAsync(style);
  };

  const checkEngineInstallation = async () => {
    try {
      const info = await FileSystem.getInfoAsync(DB_PATH);
      if (!isMountedRef.current) return;
      if (info.exists && info.size > CONCORDANCE_MIN_BYTES) {
        // Open (or reuse) the shared connection once. It stays alive for the
        // whole app session, which makes every re-entry instant.
        await getConcordanceDb();
        if (!isMountedRef.current) return;
        setEngineError('');
        setIsEngineDownloaded(true);
      } else {
        if (info.exists) await FileSystem.deleteAsync(DB_PATH, { idempotent: true });
        await closeConcordanceDb();
        if (!isMountedRef.current) return;
        setEngineError('');
        setIsEngineDownloaded(false);
      }
    } catch (e) {
      console.warn('Concordance engine check failed:', e);
      if (isMountedRef.current) {
        setEngineError(String(e?.message || e));
        setIsEngineDownloaded(false);
      }
    } finally {
      if (isMountedRef.current) setIsCheckingEngine(false);
    }
  };

  const loadTypographySettings = async () => {
    try {
      const saved = await AsyncStorage.getItem('@concordance_typography');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.verseSize) setVerseSize(parsed.verseSize);
        if (parsed.verseLineHeight) setVerseLineHeight(parsed.verseLineHeight);
        if (parsed.verseSpacing) setVerseSpacing(parsed.verseSpacing);
        if (parsed.sheetFontSize) setSheetFontSize(parsed.sheetFontSize);
      }
    } catch (e) {}
  };

  const saveTypographySettings = async (updates) => {
    try {
      const current = { verseSize, verseLineHeight, verseSpacing, sheetFontSize, ...updates };
      await AsyncStorage.setItem('@concordance_typography', JSON.stringify(current));
    } catch (e) {}
  };

  const downloadEngine = async () => {
    try {
      triggerHaptic(Haptics.ImpactFeedbackStyle.Heavy);
      setEngineError('');
      const sqliteDir = await ensureDbDirectory();
      const dirInfo = await FileSystem.getInfoAsync(sqliteDir);
      if (!dirInfo.exists) await FileSystem.makeDirectoryAsync(sqliteDir, { intermediates: true });

      await startDownload({
        id: 'concordance',
        title: 'Concordance Engine',
        screenName: 'Concordance',
        steps: [
          {
            url: DOWNLOAD_URL,
            destUri: DB_PATH,
            dirUri: sqliteDir,
            fileType: 'sqlite',
            minBytes: CONCORDANCE_MIN_BYTES,
            label: 'Downloading Concordance...',
          },
        ],
        onBeforeStart: async () => {
          await closeConcordanceDb();
        },
      });
    } catch (error) {
      if (!isMountedRef.current) return;
      Alert.alert('Download Error', 'Could not start the concordance installation.');
    }
  };

  useEffect(() => {
    if (concordanceTask?.status === 'completed' && !isEngineDownloaded) {
      checkEngineInstallation();
    } else if (concordanceTask?.status === 'error' && concordanceTask.error) {
      Alert.alert('Download Error', concordanceTask.error);
      clearTaskError('concordance');
    }
  }, [concordanceTask?.status, concordanceTask?.error, isEngineDownloaded, clearTaskError]);

  useEffect(() => {
    if (!navigation?.addListener) return undefined;
    const unsub = navigation.addListener('focus', () => {
      if (!isEngineDownloaded && !isDownloading) {
        checkEngineInstallation();
      }
    });
    return unsub;
  }, [navigation, isEngineDownloaded, isDownloading]);

  const doScrollToIndex = useCallback((index, animated) => {
    try {
      flatListRef.current?.scrollToIndex({ index, animated, viewPosition: 0.3 });
    } catch (e) {}
  }, []);

  // Verse numbers are contiguous in the concordance DB, but look the row up so
  // a gap can never send the jump to the wrong row.
  const indexForVerse = useCallback((list, verse) => {
    const found = (list || []).findIndex((v) => v.verse === verse);
    return found >= 0 ? found : Math.max(0, verse - 1);
  }, []);

  const scrollToVerseIndex = useCallback((index) => {
    if (index < 0) return;
    scrollAttemptRef.current = { index, attempts: 0 };
    // Retries are non-animated: an animation can be interrupted by rows that
    // are still mounting, which left long chapters stuck at verse 1.
    doScrollToIndex(index, index < 20);
  }, [doScrollToIndex]);

  const handleScrollToIndexFailed = useCallback((info) => {
    const list = flatListRef.current;
    if (!list) return;
    const state = scrollAttemptRef.current;
    const attempts = state.index === info.index ? state.attempts : 0;
    if (attempts >= 14) return;
    scrollAttemptRef.current = { index: info.index, attempts: attempts + 1 };

    const avg = info.averageItemLength && info.averageItemLength > 10 ? info.averageItemLength : 90;
    const highest = typeof info.highestMeasuredFrameIndex === 'number' ? info.highestMeasuredFrameIndex : -1;
    const remaining = Math.max(1, info.index - highest);
    const measuredAvg = highest > 0 && scrollOffsetRef.current > 0
      ? scrollOffsetRef.current / (highest + 1)
      : 0;
    const step = Math.max(avg, measuredAvg);
    const next = Math.max(step * info.index, scrollOffsetRef.current + step * remaining - 60);
    list.scrollToOffset({ offset: Math.max(0, next), animated: false });
    setTimeout(() => {
      doScrollToIndex(info.index, false);
    }, 80 + attempts * 70);
  }, [doScrollToIndex]);

  const loadVerses = useCallback(async (bookId, chapter) => {
    const seq = ++loadSeqRef.current;
    setIsLoadingVerses(true);
    try {
      const results = await getChapterVerses(bookId, chapter);
      if (!isMountedRef.current || seq !== loadSeqRef.current) return;
      setVerses(results || []);

      // A jump was waiting for this chapter: scroll as soon as the list has
      // committed the new rows (instead of relying on a verses-identity effect,
      // which never fires when the cached array is reused).
      const pending = pendingJumpVerseRef.current;
      if (pending != null) {
        pendingJumpVerseRef.current = null;
        // Start the estimated-offset maths from the top of the new chapter.
        scrollOffsetRef.current = 0;
        flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
        setTimeout(() => {
          if (!isMountedRef.current || seq !== loadSeqRef.current) return;
          setHighlightedVerse(pending);
          scrollToVerseIndex(indexForVerse(results, pending));
          setTimeout(() => {
            if (isMountedRef.current) setHighlightedVerse(null);
          }, 4000);
        }, 60);
      }
    } catch (error) {
      console.error('Concordance chapter load failed:', error);
      if (!isMountedRef.current || seq !== loadSeqRef.current) return;
      pendingJumpVerseRef.current = null;
      setVerses([]);
      // The file exists but could not be read (damaged download, failed index
      // build, ...). Re-run the install check so the user sees the download
      // screen with a real error instead of a silently empty chapter.
      checkEngineInstallation();
    } finally {
      if (isMountedRef.current && seq === loadSeqRef.current) setIsLoadingVerses(false);
    }
  }, [scrollToVerseIndex, indexForVerse]);

  const openStrongsSheet = async (rawId) => {
    if (!rawId) return;
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);

    const seq = ++sheetSeqRef.current;
    setSelectedStrongId(String(rawId).toUpperCase());
    setStrongsData(null);
    setStrongsRawRefs('');
    setStrongsVerses([]);
    setIsLoadingSheet(true);
    setShowBottomSheet(true);

    try {
      const { isGreek, row, displayId } = await getStrongsEntry(rawId);
      if (!isMountedRef.current || seq !== sheetSeqRef.current) return;

      setSelectedStrongId(displayId || String(rawId).toUpperCase());

      if (!row) {
        setStrongsData(null);
        setStrongsVerses([]);
        return;
      }

      setStrongsData({
        lemma: row.strongs_id || displayId,
        word: row.word || '—',
        transliteration: row.transliteration || '—',
        pronunciation: row.pronunciation || '—',
        translations: row.kjv_translations || '—',
        definition: isGreek ? (row.strongs_def || '—') : (row.meaning || '—'),
        secondaryDef: isGreek ? (row.kjv_def || '—') : (row.usage || '—'),
        extraInfo: isGreek ? (row.derivation || '—') : (row.part_of_speech || '—'),
        refsRaw: row.references_list || '',
        isGreek,
      });
      setStrongsRawRefs(row.references_list || '');

      // One query for all reference verses instead of one query per verse.
      const contextVerses = await getVersesForRefs(parseRefsString(row.references_list));
      if (!isMountedRef.current || seq !== sheetSeqRef.current) return;
      setStrongsVerses(contextVerses);
    } catch (e) {
      console.error("Strong's lookup failed:", e);
      if (!isMountedRef.current || seq !== sheetSeqRef.current) return;
      setStrongsData(null);
      setStrongsVerses([]);
    } finally {
      if (isMountedRef.current && seq === sheetSeqRef.current) setIsLoadingSheet(false);
    }
  };

  // Verse rows are memoised, so give them a stable callback that always calls
  // the latest handler without invalidating the whole list.
  openStrongsSheetRef.current = openStrongsSheet;
  const handleTagPress = useCallback((id) => {
    if (openStrongsSheetRef.current) openStrongsSheetRef.current(id);
  }, []);

  const executeSearch = async (text) => {
    const cleanText = String(text || '').trim();
    if (!cleanText) return;

    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    setSelectedLetter(null);
    setBrowseWords([]);

    try {
      const rows = await searchConcordance(cleanText);
      if (!isMountedRef.current || seq !== searchSeqRef.current) return;
      setSearchResults(rows);
    } catch (e) {
      console.error('Concordance search failed:', e);
      if (isMountedRef.current && seq === searchSeqRef.current) setSearchResults([]);
    } finally {
      if (isMountedRef.current && seq === searchSeqRef.current) setIsSearching(false);
    }
  };

  const handleLetterSelect = async (letter) => {
    triggerHaptic();

    const seq = ++searchSeqRef.current;
    setSelectedLetter(letter);
    setSearchQuery('');
    setIsSearching(true);

    try {
      const rows = await searchByLetter(letter);
      if (!isMountedRef.current || seq !== searchSeqRef.current) return;
      setBrowseWords(rows);
    } catch (e) {
      console.error('Concordance letter browse failed:', e);
      if (isMountedRef.current && seq === searchSeqRef.current) setBrowseWords([]);
    } finally {
      if (isMountedRef.current && seq === searchSeqRef.current) setIsSearching(false);
    }
  };

  const openVersePopup = (bookId, chapter, verse) => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    setVersePopup({ bookId, chapter, verse });
  };

  const handleCrossReferenceJump = (bookId, chapter, verse) => {
    setShowBottomSheet(false);
    setShowSearch(false);
    setPickerVisible(false);

    const sameChapter = bookId === activeBookId && chapter === activeChapter;

    if (sameChapter) {
      requestAnimationFrame(() => {
        setHighlightedVerse(verse);
        scrollToVerseIndex(indexForVerse(verses, verse));
        setTimeout(() => setHighlightedVerse(null), 4000);
      });
    } else {
      pendingJumpVerseRef.current = verse;
      setActiveBookId(bookId);
      setActiveChapter(chapter);
    }
  };

  const availableChapters = useMemo(() => {
    const book = booksData.find(b => b.id === activeBookId);
    const count = book?.chapters || 50;
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [activeBookId]);

  const renderVerse = useCallback(({ item }) => (
    <VerseRow
      item={item}
      isHighlighted={highlightedVerse === item.verse}
      colors={colors}
      captionSize={typography.caption.fontSize}
      verseSize={verseSize}
      verseLineHeight={verseLineHeight}
      verseSpacing={verseSpacing}
      onTagPress={handleTagPress}
    />
  ), [
    highlightedVerse,
    colors,
    typography.caption.fontSize,
    verseSize,
    verseLineHeight,
    verseSpacing,
    handleTagPress,
  ]);

  // Parsed once per Strong's entry instead of on every render.
  const strongsRefs = useMemo(() => parseRefsString(strongsRawRefs), [strongsRawRefs]);

  // ─── ENGINE CHECK / DOWNLOAD SCREEN ───────────────────────────────────────────
  if (isCheckingEngine) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={{ marginRight: 10 }}>
            <View style={{ height: 50, width: 50, borderRadius: 25, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center', alignItems: 'center' }}>
              <Ionicons name="chevron-back" size={28} color={colors.primary} />
            </View>
          </TouchableOpacity>
          <MixedText style={[styles.headerTitle, { color: colors.text, fontSize: typography.h1.fontSize }]}>Concordance</MixedText>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.centerContent}>
          <ActivityIndicator size="large" color={colors.primary} />
          <MixedText style={{ color: colors.subtext, marginTop: 14, fontSize: typography.body.fontSize }}>
            Loading Concordance…
          </MixedText>
        </View>
      </SafeAreaView>
    );
  }

  if (!isEngineDownloaded) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={{ marginRight: 10 }}>
            <View style={{ height: 50, width: 50, borderRadius: 25, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center', alignItems: 'center' }}>
              <Ionicons name="chevron-back" size={28} color={colors.primary} />
            </View>
          </TouchableOpacity>
          <MixedText style={[styles.headerTitle, { color: colors.text, fontSize: typography.h1.fontSize }]}>Concordance</MixedText>
          <View style={{ width: 40 }} />
        </View>

        <View style={styles.centerContent}>
          <View style={[styles.downloadIconRing, { borderColor: colors.primary + '40', backgroundColor: colors.glow }]}>
            <Ionicons name="library-outline" size={52} color={colors.primary} />
          </View>

          <MixedText style={[styles.downloadPrompt, { color: colors.text, fontSize: typography.title.fontSize }]}>
            Concordance Engine
          </MixedText>
          <MixedText style={{ color: colors.primary, fontSize: typography.body.fontSize, fontWeight: 'bold', marginBottom: 10 }}>
            வேதாகம கான்கார்டன்ஸ் பதிவிறக்கம்
          </MixedText>
          
          <MixedText style={[styles.downloadSub, { color: colors.subtext, fontSize: typography.subtext.fontSize, marginBottom: 5 }]}>
            Download once to unlock full Strong's dictionary, Hebrew and Greek definitions — fully offline.
          </MixedText>
          <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, textAlign: 'center', paddingHorizontal: 20, marginBottom: 20 }}>
            எபிரேய மற்றும் கிரேக்க மூல வார்த்தைகளின் அர்த்தங்கள் அடங்கியுள்ளது.
          </MixedText>

          <View style={{ backgroundColor: 'rgba(48, 209, 88, 0.1)', padding: 15, borderRadius: 10, marginBottom: 25, marginHorizontal: 20 }}>
            <MixedText style={{ color: '#30D158', fontWeight: 'bold', textAlign: 'center', marginBottom: 5 }}>
              Background Safe: You can go back, switch apps, or turn off your screen while downloading.
            </MixedText>
            <MixedText style={{ color: '#30D158', fontWeight: 'bold', textAlign: 'center', fontSize: typography.subtext.fontSize }}>
              பதிவிறக்கம் செய்யும் போது நீங்கள் பின்னால் செல்லவோ, வேறு செயலிக்கு மாறவோ, திரையை அணைக்கவோ செய்யலாம் — பதிவிறக்கம் பாதுகாப்பாக தொடரும்!
            </MixedText>
          </View>

          {engineError ? (
            <View style={{ backgroundColor: 'rgba(255, 149, 0, 0.12)', padding: 12, borderRadius: 10, marginBottom: 20, marginHorizontal: 20 }}>
              <MixedText style={{ color: '#FF9500', textAlign: 'center', fontSize: typography.subtext.fontSize, lineHeight: 20 }}>
                {engineError}
              </MixedText>
            </View>
          ) : null}

          {isDownloading ? (
            <View style={styles.progressContainer}>
              <MixedText style={{ color: colors.primary, fontWeight: '700', marginBottom: 12, fontSize: typography.body.fontSize }}>
                {concordanceTask?.status === 'queued'
                  ? 'Queued — starting soon…'
                  : concordanceTask?.status === 'verifying'
                    ? 'Verifying file…'
                    : `${concordanceTask?.statusText || 'Installing…'} ${Math.round(downloadProgress * 100)}%`}
              </MixedText>
              <View style={[styles.progressBarBg, { backgroundColor: colors.border }]}>
                <View style={[styles.progressBarFill, { backgroundColor: colors.primary, width: `${downloadProgress * 100}%` }]} />
              </View>
              <TouchableOpacity
                onPress={() => cancelDownload('concordance')}
                style={{ marginTop: 16, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: colors.border }}
              >
                <MixedText style={{ color: colors.subtext, fontWeight: '600', fontSize: typography.subtext.fontSize }}>Cancel</MixedText>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.downloadBtn, { backgroundColor: colors.primary }]}
              onPress={downloadEngine}
              activeOpacity={0.85}
            >
              <Ionicons name="cloud-download-outline" size={20} color="#000" style={{ marginRight: 8 }} />
              <MixedText style={[styles.downloadBtnText, { fontSize: typography.body.fontSize }]}>Download Now</MixedText>
            </TouchableOpacity>
          )}
        </View>
      </SafeAreaView>
    );
  }

  // ─── MAIN SCREEN ──────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>

      {/* HEADER */}
      <View style={styles.headerWrapper}>
        <BlurView
          intensity={isDark ? 40 : 80}
          tint={isDark ? 'dark' : 'light'}
          style={[styles.actionHeader, { borderColor: colors.border }]}
        >
          <TouchableOpacity
            onPress={() => { triggerHaptic(); navigation.goBack(); }}
            style={{ marginRight: 10 }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <View style={{ height: 42, width: 42, borderRadius: 21, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center', alignItems: 'center' }}>
              <Ionicons name="chevron-back" size={26} color={colors.primary} />
            </View>
          </TouchableOpacity>

          <View style={styles.centerPickersContainer}>
            <TouchableOpacity
              onPress={() => { triggerHaptic(); setPickerStep('book'); setPickerVisible(true); }}
              style={[styles.pickerBtn, { borderRightWidth: 1, borderRightColor: colors.border }]}
            >
              <MixedText style={{ color: colors.primary, fontSize: typography.body.fontSize, fontWeight: '800', flexShrink: 1 }} numberOfLines={1} adjustsFontSizeToFit>
                {getBookName(activeBookId)}
              </MixedText>
              <Ionicons name="caret-down" size={11} color={colors.primary} style={{ marginLeft: 4 }} />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => { triggerHaptic(); setPickerStep('chapter'); setPickerVisible(true); }}
              style={styles.pickerBtn}
            >
              <MixedText style={{ color: colors.primary, fontSize: typography.body.fontSize, fontWeight: '800' }}>
                {activeChapter}
              </MixedText>
              <Ionicons name="caret-down" size={11} color={colors.primary} style={{ marginLeft: 4 }} />
            </TouchableOpacity>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TouchableOpacity
              onPress={() => { triggerHaptic(); setShowTypography(true); }}
              style={styles.iconBtn}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            >
              <Ionicons name="text" size={21} color={colors.text} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => { triggerHaptic(); setShowSearch(true); }}
              style={styles.iconBtn}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
            >
              <Ionicons name="search" size={21} color={colors.text} />
            </TouchableOpacity>
          </View>
        </BlurView>
      </View>

      {/* VERSE LIST */}
      {isLoadingVerses && verses.length === 0 ? (
        <View style={styles.centerContent}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={verses}
          keyExtractor={(item) => `v-${item.verse}`}
          contentContainerStyle={{ padding: 15, paddingBottom: 100 }}
          onScroll={(e) => { scrollOffsetRef.current = e.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
          // Keep the mounted window small: a chapter like Psalm 119 has 176
          // verses and thousands of Strong's tags. The old defaults kept many
          // screens of that view tree alive and pushed low-RAM phones into OOM.
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          updateCellsBatchingPeriod={40}
          windowSize={9}
          removeClippedSubviews={Platform.OS === 'android'}
          renderItem={renderVerse}
          onScrollToIndexFailed={handleScrollToIndexFailed}
        />
      )}

      {/* BOOK / CHAPTER / VERSE PICKER */}
      <BiblePickers
        visible={pickerVisible}
        pickerStep={pickerStep}
        selectedTestament={selectedTestament}
        availableChapters={availableChapters}
        availableVerses={pickerVerses}
        colors={colors}
        isDark={isDark}
        appFontSize={appFontSize}
        bibleLanguage="english"
        onClose={() => setPickerVisible(false)}
        onBack={() => {
          if (pickerStep === 'verse') setPickerStep('chapter');
          else if (pickerStep === 'chapter') setPickerStep('book');
        }}
        onTestamentSelect={setSelectedTestament}
        onBookSelect={(id) => {
          triggerHaptic();
          setActiveBookId(id);
          setPickerStep('chapter');
        }}
        onChapterSelect={async (ch) => {
          triggerHaptic();
          setActiveChapter(ch);
          setPickerStep('verse');
          try {
            const maxV = (await getMaxVerse(activeBookId, ch)) || 30;
            setPickerVerses(Array.from({ length: maxV }, (_, i) => i + 1));
          } catch (e) {
            setPickerVerses(Array.from({ length: 30 }, (_, i) => i + 1));
          }
        }}
        onVerseSelect={(v) => {
          triggerHaptic();
          handleCrossReferenceJump(activeBookId, activeChapter, v);
        }}
      />

      {/* TYPOGRAPHY MODAL */}
      <Modal visible={showTypography} transparent animationType="fade" onRequestClose={() => setShowTypography(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setShowTypography(false)}>
          <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFillObject} />
          <View
            style={[styles.bottomSheet, { backgroundColor: isDark ? '#0F131A' : '#FFFFFF', borderColor: colors.border }]}
            onStartShouldSetResponder={() => true}
          >
            <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
              <MixedText style={{ color: colors.text, fontSize: typography.h1.fontSize, fontWeight: '700' }}>Typography</MixedText>
              <TouchableOpacity onPress={() => setShowTypography(false)}>
                <Ionicons name="close-circle" size={26} color={colors.subtext} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ padding: 20 }} showsVerticalScrollIndicator={false}>
              <MixedText style={[styles.sectionTitle, { color: colors.subtext, fontSize: typography.h2.fontSize }]}>BIBLE TEXT SIZE</MixedText>
              <View style={styles.toggleRow}>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const s = Math.max(14, verseSize - 2); setVerseSize(s); saveTypographySettings({ verseSize: s }); }}
                >
                  <MixedText style={{ color: colors.text, fontWeight: '700' }}>A−</MixedText>
                </TouchableOpacity>
                <MixedText style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>{verseSize}</MixedText>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const s = Math.min(36, verseSize + 2); setVerseSize(s); saveTypographySettings({ verseSize: s }); }}
                >
                  <MixedText style={{ color: colors.text, fontWeight: '700' }}>A+</MixedText>
                </TouchableOpacity>
              </View>

              <MixedText style={[styles.sectionTitle, { color: colors.subtext, marginTop: 16, fontSize: typography.h2.fontSize }]}>LINE HEIGHT</MixedText>
              <View style={styles.toggleRow}>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const l = Math.max(22, verseLineHeight - 2); setVerseLineHeight(l); saveTypographySettings({ verseLineHeight: l }); }}
                >
                  <Ionicons name="remove" size={18} color={colors.text} />
                </TouchableOpacity>
                <MixedText style={{ color: colors.text, fontWeight: '800' }}>{verseLineHeight}</MixedText>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const l = Math.min(52, verseLineHeight + 2); setVerseLineHeight(l); saveTypographySettings({ verseLineHeight: l }); }}
                >
                  <Ionicons name="add" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>

              <MixedText style={[styles.sectionTitle, { color: colors.subtext, marginTop: 16, fontSize: typography.h2.fontSize }]}>LETTER SPACING</MixedText>
              <View style={[styles.toggleRow, { marginBottom: 20 }]}>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const s = parseFloat(Math.max(-0.5, verseSpacing - 0.25).toFixed(2)); setVerseSpacing(s); saveTypographySettings({ verseSpacing: s }); }}
                >
                  <Ionicons name="remove" size={18} color={colors.text} />
                </TouchableOpacity>
                <MixedText style={{ color: colors.text, fontWeight: '800' }}>{verseSpacing.toFixed(1)}</MixedText>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const s = parseFloat(Math.min(3, verseSpacing + 0.25).toFixed(2)); setVerseSpacing(s); saveTypographySettings({ verseSpacing: s }); }}
                >
                  <Ionicons name="add" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>

              <View style={[styles.divider, { backgroundColor: colors.border }]} />

              <MixedText style={[styles.sectionTitle, { color: colors.subtext, marginTop: 16, fontSize: typography.h2.fontSize }]}>DEFINITION SHEET SIZE</MixedText>
              <View style={[styles.toggleRow, { marginBottom: 30 }]}>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const s = Math.max(12, sheetFontSize - 2); setSheetFontSize(s); saveTypographySettings({ sheetFontSize: s }); }}
                >
                  <MixedText style={{ color: colors.text, fontWeight: '700' }}>A−</MixedText>
                </TouchableOpacity>
                <MixedText style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>{sheetFontSize}</MixedText>
                <TouchableOpacity
                  style={[styles.controlBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => { const s = Math.min(30, sheetFontSize + 2); setSheetFontSize(s); saveTypographySettings({ sheetFontSize: s }); }}
                >
                  <MixedText style={{ color: colors.text, fontWeight: '700' }}>A+</MixedText>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* SEARCH MODAL */}
      <Modal visible={showSearch} transparent animationType="slide" onRequestClose={() => setShowSearch(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={[styles.searchHeaderRow, { borderBottomColor: colors.border }]}>
            <TouchableOpacity onPress={() => setShowSearch(false)} style={styles.iconBtn}>
              <Ionicons name="close" size={26} color={colors.text} />
            </TouchableOpacity>
            <View style={[styles.searchBox, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <Ionicons name="search" size={17} color={colors.subtext} style={{ marginRight: 8 }} />
              <TextInput
                style={{ flex: 1, color: colors.text, fontSize: typography.body.fontSize, fontFamily: getInputFontFamily(resolvedFonts) }}
                placeholder="Word or Strong's ID (e.g. G5485, H7225)"
                placeholderTextColor={colors.subtext}
                value={searchQuery}
                onChangeText={setSearchQuery}
                onSubmitEditing={() => executeSearch(searchQuery)}
                returnKeyType="search"
                autoFocus
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => { setSearchQuery(''); setSearchResults([]); }} style={{ padding: 4 }}>
                  <Ionicons name="close-circle" size={16} color={colors.subtext} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {!searchQuery && (
            <View style={styles.azWrapper}>
              <MixedText style={[styles.sectionTitle, { color: colors.subtext, marginHorizontal: 16, marginBottom: 12, fontSize: typography.h2.fontSize }]}>
                BROWSE BY LETTER
              </MixedText>
              <View style={styles.azGridContainer}>
                {['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'].map((letter) => (
                  <TouchableOpacity
                    key={letter}
                    style={[
                      styles.azLetterCard,
                      { borderColor: colors.border, backgroundColor: colors.card },
                      selectedLetter === letter && { backgroundColor: colors.primary, borderColor: colors.primary }
                    ]}
                    onPress={() => handleLetterSelect(letter)}
                  >
                    <MixedText style={{ color: selectedLetter === letter ? '#000' : colors.text, fontWeight: '800', fontSize: typography.subtext.fontSize }}>
                      {letter}
                    </MixedText>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {isSearching ? (
            <View style={styles.centerContent}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <FlatList
              data={selectedLetter ? browseWords : searchResults}
              keyExtractor={(item, index) => `search-${index}`}
              contentContainerStyle={{ paddingHorizontal: 15, paddingBottom: 50 }}
              ListEmptyComponent={
                (searchQuery || selectedLetter) ? (
                  <View style={styles.centerContent}>
                    <Ionicons name="search-outline" size={40} color={colors.border} style={{ marginBottom: 10 }} />
                    <MixedText style={{ color: colors.subtext, textAlign: 'center' }}>No results found</MixedText>
                    <MixedText style={{ color: colors.primary, textAlign: 'center', fontSize: typography.subtext.fontSize, marginTop: 15, lineHeight: 22 }}>
                      {`If data failed to load, go to:
Settings -> Manage Storage -> Delete Concordance
and redownload the file fully.`}
                    </MixedText>
                  </View>
                ) : null
              }
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[styles.searchResultCard, { borderColor: colors.border, backgroundColor: colors.card }]}
                  onPress={() => {
                    setShowSearch(false);
                    setTimeout(() => openStrongsSheet(item.strongs_id), 300);
                  }}
                  activeOpacity={0.75}
                >
                  <View style={[styles.strongTagChip, { backgroundColor: colors.glow, paddingHorizontal: 8, paddingVertical: 4 }]}>
                    <MixedText style={{ color: colors.primary, fontWeight: '700', fontSize: typography.caption.fontSize }}>{item.strongs_id}</MixedText>
                  </View>
                  <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, marginLeft: 12, flex: 1 }} numberOfLines={1}>
                    {item.word_use}
                  </MixedText>
                  <Ionicons name="chevron-forward" size={16} color={colors.border} />
                </TouchableOpacity>
              )}
            />
          )}
        </SafeAreaView>
      </Modal>

      {/* STRONG'S BOTTOM SHEET */}
      <Modal
        visible={showBottomSheet}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (versePopup) setVersePopup(null);
          else closeBottomSheet();
        }}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={closeBottomSheet} />

          <Animated.View
            style={[
              styles.bottomSheet,
              styles.bottomSheetShadow,
              {
                height: '92%',
                backgroundColor: isDark ? '#0A0E14' : '#FAFAFA',
                borderColor: colors.border,
                transform: [{ translateY: sheetPanY }],
              },
            ]}
          >
            {/* Drag zone — handle + header. Swipe down anywhere here to close. */}
            <View {...sheetPanResponder.panHandlers}>
              <View style={[styles.sheetHandle, { backgroundColor: colors.primary + '55' }]} />

              {/* Sheet top header — just close button */}
              <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', fontFamily: Platform.OS === 'ios' ? 'Avenir-Heavy' : 'sans-serif-condensed' }}>
                  {strongsData ? (strongsData.isGreek ? 'New Testament · Greek' : 'Old Testament · Hebrew') : 'Strong\'s Definition'}
                </MixedText>
                <TouchableOpacity
                  onPress={closeBottomSheet}
                  style={[styles.sheetCloseBtn, { backgroundColor: colors.card }]}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>
            </View>

            {isLoadingSheet ? (
              <View style={styles.centerContent}>
                <ActivityIndicator size="large" color={colors.primary} />
                <MixedText style={{ color: colors.subtext, marginTop: 12, fontSize: typography.subtext.fontSize }}>Loading definition…</MixedText>
              </View>
            ) : !strongsData ? (
              <View style={styles.centerContent}>
                <Ionicons name="help-circle-outline" size={44} color={colors.border} style={{ marginBottom: 10 }} />
                <MixedText style={{ color: colors.subtext, textAlign: 'center', fontSize: typography.body.fontSize }}>
                  No definition found for {selectedStrongId}
                </MixedText>
                <MixedText style={{ color: colors.subtext, textAlign: 'center', fontSize: typography.subtext.fontSize, marginTop: 8, paddingHorizontal: 24 }}>
                  This Strong's ID may not exist in the database or uses a different format.
                </MixedText>
              </View>
            ) : (
              <ScrollView contentContainerStyle={{ paddingBottom: 60 }} showsVerticalScrollIndicator={false}>

                {/* ── IDENTITY BLOCK ── */}
                <View style={[styles.identityBlock, { borderBottomColor: colors.border }]}>

                  {/* Strong ID — small pill badge */}
                  <View style={[styles.strongIdBadge, { backgroundColor: colors.glow, borderColor: colors.primary + '40' }]}>
                    <MixedText style={[styles.strongIdLabel, { color: colors.primary }]}>
                      {strongsData.lemma}
                    </MixedText>
                  </View>

                  {/* Original word — center, big */}
                  <MixedText style={[styles.originalWord, { color: colors.text }]}>
                    {strongsData.word}
                  </MixedText>

                  {/* Transliteration — center, italic serif */}
                  <MixedText style={[styles.transliterationText, { color: colors.subtext }]}>
                    {strongsData.transliteration}
                  </MixedText>

                  {/* Small accent rule — closes off the identity block */}
                  <View style={[styles.identityRule, { backgroundColor: colors.primary }]} />
                </View>

                {/* ── DETAIL ROWS ── */}
                <View style={styles.detailBlock}>

                  {/* pronunciation */}
                  {strongsData.pronunciation && strongsData.pronunciation !== '—' && (
                    <View style={styles.detailRow}>
                      <MixedText style={[styles.detailLabel, { color: colors.primary }]}>pronunciation</MixedText>
                      <MixedText style={[styles.detailValue, { color: colors.text, fontSize: sheetFontSize }]}>
                        {strongsData.pronunciation}
                      </MixedText>
                    </View>
                  )}

                  {/* derivation / part of speech */}
                  {strongsData.extraInfo && strongsData.extraInfo !== '—' && (
                    <View style={styles.detailRow}>
                      <MixedText style={[styles.detailLabel, { color: colors.primary }]}>
                        {strongsData.isGreek ? 'derivation' : 'part of speech'}
                      </MixedText>
                      <MixedText style={[styles.detailValue, { color: colors.text, fontSize: sheetFontSize }]}>
                        {strongsData.extraInfo}
                      </MixedText>
                    </View>
                  )}

                  {/* strongs def / meaning */}
                  <View style={styles.detailRow}>
                    <MixedText style={[styles.detailLabel, { color: colors.primary }]}>
                      {strongsData.isGreek ? 'strongs def' : 'meaning'}
                    </MixedText>
                    <MixedText style={[styles.detailValue, { color: colors.text, fontSize: sheetFontSize }]}>
                      {strongsData.definition || '—'}
                    </MixedText>
                  </View>

                  {/* kjv def / usage */}
                  <View style={styles.detailRow}>
                    <MixedText style={[styles.detailLabel, { color: colors.primary }]}>
                      {strongsData.isGreek ? 'KJV def' : 'usage'}
                    </MixedText>
                    <MixedText style={[styles.detailValue, { color: colors.text, fontSize: sheetFontSize }]}>
                      {strongsData.secondaryDef || '—'}
                    </MixedText>
                  </View>

                  {/* kjv translations */}
                  <View style={styles.detailRow}>
                    <MixedText style={[styles.detailLabel, { color: colors.primary }]}>KJV translations</MixedText>
                    <MixedText style={[styles.detailValue, { color: colors.text, fontSize: sheetFontSize }]}>
                      {strongsData.translations || '—'}
                    </MixedText>
                  </View>

                  {/* references list — as tappable pill chips */}
                  {strongsRawRefs ? (
                    <View style={styles.detailRow}>
                      <MixedText style={[styles.detailLabel, { color: colors.primary }]}>references list</MixedText>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 2 }}>
                        {strongsRefs.slice(0, 150).map((ref, idx) => (
                          <TouchableOpacity
                            key={`ref-${idx}`}
                            onPress={() => openVersePopup(ref.b, ref.c, ref.v)}
                            activeOpacity={0.6}
                            style={[styles.refChip, { backgroundColor: colors.card, borderColor: colors.border }]}
                          >
                            <MixedText style={[styles.refChipText, { color: colors.primary, fontSize: sheetFontSize - 3 }]}>
                              {getBookName(ref.b)} {ref.c}:{ref.v}
                            </MixedText>
                          </TouchableOpacity>
                        ))}
                        {strongsRefs.length > 150 && (
                          <MixedText style={{ color: colors.subtext, fontSize: sheetFontSize - 4, marginTop: 6 }}>
                            +{strongsRefs.length - 150} more
                          </MixedText>
                        )}
                      </View>
                    </View>
                  ) : null}
                </View>

                {/* ── VERSE CARDS ── */}
                {strongsVerses.length > 0 && (
                  <View style={[styles.versesSection, { borderTopColor: colors.border }]}>
                    <MixedText style={[styles.sectionTitle, { color: colors.primary, paddingHorizontal: 20, paddingTop: 20, marginBottom: 12 }]}>
                      VERSES  ({strongsVerses.length})
                    </MixedText>
                    {strongsVerses.map((vItem, idx) => (
                      <TouchableOpacity
                        key={`ctx-${idx}`}
                        style={[
                          styles.contextVerseCard,
                          { backgroundColor: colors.card, borderColor: colors.border, borderLeftColor: colors.primary, marginHorizontal: 16 },
                        ]}
                        onPress={() => openVersePopup(vItem.book_id, vItem.chapter, vItem.verse)}
                        activeOpacity={0.75}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 7 }}>
                          <View style={[styles.refBadge, { backgroundColor: colors.glow }]}>
                            <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, fontWeight: '700' }}>
                              {getBookName(vItem.book_id)} {vItem.chapter}:{vItem.verse}
                            </MixedText>
                          </View>
                          <Ionicons name="arrow-forward-outline" size={13} color={colors.primary} style={{ marginLeft: 6 }} />
                        </View>
                        <MixedText style={{ color: colors.text, fontSize: sheetFontSize - 2, lineHeight: sheetFontSize + 8 }} numberOfLines={3}>
                          {(vItem.tagged_text || '').replace(HTML_TAG_REGEX, '').replace(/<[HG]\d+>/g, '')}
                        </MixedText>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </ScrollView>
            )}
          </Animated.View>
        </View>
        <VersePopupModal
          visible={!!versePopup}
          useModal={false}
          bookId={versePopup?.bookId}
          chapter={versePopup?.chapter}
          verse={versePopup?.verse}
          onClose={() => setVersePopup(null)}
          onOpenBible={() => {
            setVersePopup(null);
            setShowBottomSheet(false);
            setShowSearch(false);
          }}
        />
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centerContent: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },

  // Download screen
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 15 },
  headerTitle: { fontWeight: 'bold' },
  downloadIconRing: { width: 110, height: 110, borderRadius: 55, borderWidth: 2, justifyContent: 'center', alignItems: 'center', marginBottom: 28 },
  downloadPrompt: { fontWeight: '800', marginBottom: 10, textAlign: 'center' },
  downloadSub: { textAlign: 'center', marginBottom: 30, paddingHorizontal: 28, lineHeight: 22 },
  downloadBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 32, borderRadius: 28 },
  downloadBtnText: { color: '#000', fontWeight: '800', fontSize: 16 },
  progressContainer: { width: '100%', alignItems: 'center', marginTop: 10 },
  progressBarBg: { width: '78%', height: 6, borderRadius: 3, overflow: 'hidden' },
  progressBarFill: { height: '100%', borderRadius: 3 },

  // Header
  headerWrapper: { paddingHorizontal: 15, paddingBottom: 10, paddingTop: 5 },
  actionHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 20, borderWidth: 1, overflow: 'hidden' },
  iconBtn: { padding: 9 },
  centerPickersContainer: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(128,128,128,0.1)', borderRadius: 15, marginHorizontal: 6, height: 40 },
  pickerBtn: { flex: 1, height: '100%', justifyContent: 'center', alignItems: 'center', flexDirection: 'row' },

  // Verse list
  verseContainer: { flexDirection: 'row', marginBottom: 16, paddingHorizontal: 4 },
  verseBody: { flex: 1 },
  verseHighlighted: { backgroundColor: 'rgba(255,215,0,0.22)', borderRadius: 10, padding: 6 },
  verseNumBubble: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, justifyContent: 'center', alignItems: 'center', marginRight: 12, marginTop: 5, flexShrink: 0 },
  strongTagChip: { paddingHorizontal: 5, paddingVertical: 2, borderRadius: 5, marginHorizontal: 1.5, justifyContent: 'center', alignItems: 'center' },

  // Modals
  modalOverlay: { flex: 1, justifyContent: 'flex-end' },
  bottomSheet: { width: '100%', borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, overflow: 'hidden' },
  sheetHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(128,128,128,0.35)', alignSelf: 'center', marginTop: 10, marginBottom: 2 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 14, paddingBottom: 14, borderBottomWidth: 1 },
  sheetCloseBtn: { width: 32, height: 32, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  strongIdBadge: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1, marginBottom: 14 },

  // ── NEW: Identity block (top of sheet) ──
  identityBlock: {
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 22,
    borderBottomWidth: 1,
  },
  strongIdLabel: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    fontFamily: Platform.OS === 'ios' ? 'Avenir-Heavy' : 'sans-serif-condensed',
  },
  originalWord: {
    fontSize: 36,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    textAlign: 'center',
    marginBottom: 8,
  },
  transliterationText: {
    fontSize: 18,
    fontStyle: 'italic',
    textAlign: 'center',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
  },
  identityRule: {
    width: 32,
    height: 3,
    borderRadius: 2,
    marginTop: 16,
    opacity: 0.55,
  },

  // ── NEW: Detail block (label + value rows) ──
  detailBlock: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
  },
  detailRow: {
    marginBottom: 20,
  },
  detailLabel: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    marginBottom: 6,
    fontFamily: Platform.OS === 'ios' ? 'Avenir-Heavy' : 'sans-serif-condensed',
  },
  detailValue: {
    lineHeight: 28,
    letterSpacing: 0.15,
  },
  refChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    marginRight: 6,
    marginBottom: 6,
  },
  refChipText: {
    fontWeight: '600',
  },

  // ── Verses section ──
  versesSection: { borderTopWidth: 1, paddingBottom: 20 },

  // Typography modal
  sectionTitle: { fontSize: 12, fontWeight: '900', letterSpacing: 1.4, marginBottom: 10, fontFamily: Platform.OS === 'ios' ? 'Avenir-Heavy' : 'sans-serif-condensed' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginVertical: 6 },
  controlBtn: { width: 46, height: 46, borderRadius: 13, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  divider: { height: 1, marginVertical: 8 },

  // Search modal
  searchHeaderRow: { flexDirection: 'row', alignItems: 'center', padding: 12, borderBottomWidth: 1 },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, height: 44, marginLeft: 8 },
  azWrapper: { paddingVertical: 14 },
  azGridContainer: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, justifyContent: 'space-between' },
  azLetterCard: { width: '14%', aspectRatio: 1, borderRadius: 10, borderWidth: 1, justifyContent: 'center', alignItems: 'center', marginBottom: 9 },
  searchResultCard: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 14, borderWidth: 1, marginBottom: 9 },

  // Bottom sheet content (kept for verse cards)
  contextVerseCard: { padding: 14, borderRadius: 14, borderWidth: 1, borderLeftWidth: 3, marginBottom: 10 },
  refBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },

  bottomSheetShadow: Platform.select({
    ios: { shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: -4 } },
    android: { elevation: 18 },
  }),
});