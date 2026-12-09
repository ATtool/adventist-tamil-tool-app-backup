import MixedText from '../components/MixedText.js';
import { useState, useEffect } from 'react';
import { View, Text, Switch, StyleSheet, ScrollView, TouchableOpacity, Modal, Alert, LayoutAnimation, TextInput, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Slider from '@react-native-community/slider';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import * as FileSystem from 'expo-file-system/legacy';
import { useSettings } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import { resolveFace } from '../theme/fontUtils';
import FontSettingsModal from '../components/FontSettingsModal';
import FontPickerModal from '../components/FontPickerModal';
import { useNavigation } from '@react-navigation/native';
import { EGW_BOOKS_DATA } from '../data/egwBooks'; 
import { DB_DIRECTORY, dbPath, ensureDbDirectory } from '../utils/dbPaths';
import { closeConcordanceDb } from '../utils/ConcordanceDb';

// Enable LayoutAnimation for Android
// LayoutAnimation is enabled by default in the New Architecture.
// if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
//   UIManager.setLayoutAnimationEnabledExperimental(true);
// }

const PROTECTED_DBS = ['KJV.db', 'TAMIL.db', 'zion.db', 'Zion.db', 'Thirumarai.db', 'cross_references.db', 'UserData.db', 'UserData.db-journal'];

const DICTIONARY_FILES = {
  'easton_ebd2.db': 'Easton’s Dictionary',
  'hastings_dict_bible.db': 'Hastings’ Dictionary',
  'hitchcock_bible_names.db': 'Hitchcock’s Names',
  'smith_bibledict.db': 'Smith’s Dictionary'
};

const CONCORDANCE_FILE = 'bible_concordance_final.db';
const STUDY_DB_FILE = 'study_optimized.db';
const MAPS_FOLDER = 'BibleMaps';

export default function SettingsScreen() {
  const navigation = useNavigation();
  // Added typography and restoreDefaultTextSettings here!
  const {
    colors, isDark, setTheme, appFontSize, setAppFontSize,
    hapticsEnabled, setHapticsEnabled, activeEnglishVersion, setActiveEnglishVersion,
    typography, restoreDefaultTextSettings,
    fontSettings, resolvedFonts, setMasterFont, resetFontSettings,
  } = useSettings();
  const {
    authMode,
    userName,
    userEmail,
    isAdmin,
    isSigningIn,
    signInWithGoogle,
    updateUserName,
    signOutGoogle,
  } = useAuth();

  const [showEditNameModal, setShowEditNameModal] = useState(false);
  const [tempNameInput, setTempNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);

  const [showStorageModal, setShowStorageModal] = useState(false);
  const [showFontSettings, setShowFontSettings] = useState(false);
  const [fontPicker, setFontPicker] = useState(null);
  const [downloadedBibles, setDownloadedBibles] = useState([]);
  const [downloadedDicts, setDownloadedDicts] = useState([]);
  const [downloadedMagazines, setDownloadedMagazines] = useState([]);
  const [downloadedEGWBooks, setDownloadedEGWBooks] = useState([]); 
  const [isConcordanceDownloaded, setIsConcordanceDownloaded] = useState(false);
  const [isStudyDownloaded, setIsStudyDownloaded] = useState(false);

  // Live preview faces for the Font & Typography card.
  const englishPreviewFace = resolveFace(resolvedFonts.masterEnglish, false, false);
  const tamilPreviewFace = resolveFace(resolvedFonts.masterTamil, false, false);

  // Accordion state (null means all closed, otherwise stores the active section key)
  const [expandedSection, setExpandedSection] = useState(null);

  const fetchDownloadedVersions = async () => {
    try {
      const pdfDirectory = FileSystem.documentDirectory + 'SQLite';
      const pdfDirInfo = await FileSystem.getInfoAsync(pdfDirectory);
      if (!pdfDirInfo.exists) {
        await FileSystem.makeDirectoryAsync(pdfDirectory, { intermediates: true });
      }

      await ensureDbDirectory();

      const readDirectorySafe = async (dir) => {
        try {
          return await FileSystem.readDirectoryAsync(dir);
        } catch (e) {
          return [];
        }
      };

      // Databases live in expo-sqlite's directory, PDFs live with the documents.
      // In production builds these are the same folder; in Expo Go they differ.
      const dbFiles = await readDirectorySafe(DB_DIRECTORY);
      const pdfFiles = await readDirectorySafe(pdfDirectory);
      const dictFilesArray = Object.keys(DICTIONARY_FILES);

      const bibles = dbFiles.filter(f => 
        f.endsWith('.db') && 
        !PROTECTED_DBS.includes(f) && 
        !dictFilesArray.includes(f) && 
        f.toLowerCase() !== CONCORDANCE_FILE &&
        f.toLowerCase() !== STUDY_DB_FILE &&
        !f.toLowerCase().includes('concordance')
      );
      const dicts = dbFiles.filter(f => dictFilesArray.includes(f));
      const magazines = pdfFiles.filter(f => f.startsWith('mag_') && f.endsWith('.pdf'));
      
      setDownloadedBibles(bibles);
      setDownloadedDicts(dicts);
      setDownloadedMagazines(magazines);
      
      const concPath = DB_DIRECTORY + CONCORDANCE_FILE;
      const concInfo = await FileSystem.getInfoAsync(concPath);
      setIsConcordanceDownloaded(concInfo.exists && concInfo.size > 100 * 1024);

      const studyPath = DB_DIRECTORY + STUDY_DB_FILE;
      const studyInfo = await FileSystem.getInfoAsync(studyPath);
      setIsStudyDownloaded(studyInfo.exists && studyInfo.size > 100 * 1024);

      const rootFiles = await FileSystem.readDirectoryAsync(FileSystem.documentDirectory);
      const egwPdfs = rootFiles.filter(f => f.endsWith('.pdf') && !f.startsWith('mag_'));
      
      const matchedBooks = [];
      for (let file of egwPdfs) {
        const bookId = file.replace('.pdf', '');
        const bookData = EGW_BOOKS_DATA.find(b => b.id === bookId);
        if (bookData) {
          matchedBooks.push(bookData);
        }
      }
      setDownloadedEGWBooks(matchedBooks);
      
    } catch (error) {
      console.log("Error reading versions:", error);
    }
  };

  useEffect(() => {
    if (showStorageModal) {
      fetchDownloadedVersions();
    }
  }, [showStorageModal]);

  const toggleHaptics = () => {
    if (!hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); 
    setHapticsEnabled(!hapticsEnabled);
  };

  const toggleSection = (section) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedSection(prev => (prev === section ? null : section));
  };

  const getDisplayName = (fileName) => {
    if (fileName.startsWith('mag_')) return fileName.replace('mag_', '').replace('.pdf', '');
    if (DICTIONARY_FILES[fileName]) return DICTIONARY_FILES[fileName];
    if (fileName.toLowerCase() === CONCORDANCE_FILE) return "Strong's Concordance";
    return fileName.replace('.db', '');
  };

  const confirmDeleteEgwBook = (book) => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      "Delete Book",
      `Are you sure you want to permanently delete "${book.title_english}"?`,
      [
        { text: "Cancel", style: "cancel" },
        { 
          text: "Delete", 
          style: "destructive", 
          onPress: async () => {
            try {
              const uri = FileSystem.documentDirectory + `${book.id}.pdf`;
              await FileSystem.deleteAsync(uri, { idempotent: true });
              fetchDownloadedVersions();
            } catch (e) { console.log("Delete error:", e); }
          } 
        }
      ]
    );
  };

  const confirmDelete = (fileName) => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    if (fileName === 'study_package') {
      Alert.alert(
        "Delete Package",
        "Are you sure you want to permanently delete Bible Verse Explanations (Database & Maps)?",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Delete", style: "destructive", onPress: () => deleteStudyPackage() }
        ]
      );
      return;
    }

    Alert.alert(
      "Delete File",
      `Are you sure you want to permanently delete ${getDisplayName(fileName)}?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => deleteVersion(fileName) }
      ]
    );
  };

  const deleteStudyPackage = async () => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    try {
      const dbUri = dbPath(STUDY_DB_FILE);
      const mapsUri = FileSystem.documentDirectory + MAPS_FOLDER;
      
      await FileSystem.deleteAsync(dbUri, { idempotent: true });
      await FileSystem.deleteAsync(mapsUri, { idempotent: true });
      
      setIsStudyDownloaded(false);
      fetchDownloadedVersions();
    } catch (e) { console.log("Delete error:", e); }
  };

  const deleteVersion = async (fileName) => {
    if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    try {
      const uri = fileName.startsWith('mag_')
        ? FileSystem.documentDirectory + 'SQLite/' + fileName
        : dbPath(fileName);

      if (fileName.toLowerCase() === CONCORDANCE_FILE) {
        // Close the shared connection before removing the file, otherwise the
        // open handle keeps the old database alive (and stale WAL files can be
        // replayed over the next download).
        await closeConcordanceDb();
        for (const suffix of ['-wal', '-shm', '-journal']) {
          try {
            await FileSystem.deleteAsync(uri + suffix, { idempotent: true });
          } catch (e) {}
        }
      }

      await FileSystem.deleteAsync(uri, { idempotent: true });
      
      if (fileName.toLowerCase() === CONCORDANCE_FILE) {
        setIsConcordanceDownloaded(false);
      } else if (!fileName.startsWith('mag_')) {
        const versionId = fileName.replace('.db', '');
        if (activeEnglishVersion === versionId) {
          setActiveEnglishVersion('KJV');
        }
      }
      fetchDownloadedVersions();
    } catch (e) { console.log("Delete error:", e); }
  };

  const renderAccordionHeader = (title, sectionKey, count) => {
    const isExpanded = expandedSection === sectionKey;
    return (
      <TouchableOpacity 
        activeOpacity={0.8} 
        onPress={() => toggleSection(sectionKey)} 
        style={[
          styles.accordionHeader, 
          { backgroundColor: isExpanded ? 'rgba(0, 240, 255, 0.05)' : colors.card, borderColor: isExpanded ? colors.primary : colors.border }
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <MixedText style={{ color: isExpanded ? colors.primary : colors.text, fontSize: typography.body.fontSize, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 1, includeFontPadding: false }}>{title}</MixedText>
          <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginLeft: 8, includeFontPadding: false }}>({count})</MixedText>
        </View>
        <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={20} color={isExpanded ? colors.primary : colors.subtext} />
      </TouchableOpacity>
    );
  };

  const toolsCount = (isStudyDownloaded ? 1 : 0) + (isConcordanceDownloaded ? 1 : 0);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <LinearGradient colors={isDark ? ['#0A1929', colors.background] : ['#FFFFFF', colors.background]} style={StyleSheet.absoluteFillObject} />
      
      <SafeAreaView style={{ flex: 1 }} edges={['top']}>
        
        <View style={[styles.header, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <View style={{ height: 50, width: 50, borderRadius: 25, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center', alignItems: 'center' }}>
              <Ionicons name="chevron-back" size={28} color={colors.primary} />
            </View>
          </TouchableOpacity>
          <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 10 }}>
            <MixedText numberOfLines={1} adjustsFontSizeToFit style={[styles.headerTitle, { color: colors.text, fontSize: typography.h1.fontSize, includeFontPadding: false }]}>Settings</MixedText>
          </View>
          <View style={{ width: 50 }} />
        </View>

        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
          
          <MixedText style={[styles.sectionTitle, { color: colors.primary, fontSize: typography.h2.fontSize, includeFontPadding: false }]}>ACCOUNT & SYNC</MixedText>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 28 }]}>
            {/* Profile & Edit Name Row */}
            <View style={[styles.cardRow, { borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 14 }]}>
              <View style={[styles.rowLeft, { flex: 1, paddingRight: 10 }]}>
                <View style={[styles.themeIconCircle, { backgroundColor: authMode === 'google' ? 'rgba(48, 209, 88, 0.14)' : colors.glow }]}>
                  <Ionicons name={authMode === 'google' ? 'cloud-done' : 'person-outline'} size={21} color={authMode === 'google' ? '#30D158' : colors.primary} />
                </View>
                <View style={{ marginLeft: 14, flex: 1 }}>
                  <MixedText numberOfLines={1} style={[styles.rowText, { color: colors.text, fontSize: typography.body.fontSize, marginLeft: 0, fontWeight: '700', includeFontPadding: false }]}>
                    {userName || 'Guest'}
                  </MixedText>
                  <MixedText numberOfLines={1} style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2, includeFontPadding: false }}>
                    {authMode === 'google' ? `Synced • ${userEmail}` : 'Guest Mode (Local only)'}
                  </MixedText>
                </View>
              </View>

              <TouchableOpacity
                onPress={() => {
                  if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setTempNameInput(userName || '');
                  setShowEditNameModal(true);
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: colors.glow,
                  borderColor: colors.primary,
                  borderWidth: 1,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 12,
                }}
              >
                <Ionicons name="pencil" size={14} color={colors.primary} />
                <MixedText style={{ color: colors.primary, fontSize: typography.caption.fontSize, fontWeight: 'bold', marginLeft: 5 }}>
                  Edit Name
                </MixedText>
              </TouchableOpacity>
            </View>

            {/* Google Sign-In (Guest Mode) OR Sign Out (Google Mode) */}
            {authMode !== 'google' ? (
              <TouchableOpacity
                activeOpacity={0.8}
                disabled={isSigningIn}
                onPress={() => {
                  if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  signInWithGoogle();
                }}
                style={[styles.cardRow, isAdmin && { borderBottomWidth: 1, borderBottomColor: colors.border }]}
              >
                <View style={[styles.rowLeft, { flex: 1 }]}>
                  <View style={[styles.themeIconCircle, { backgroundColor: 'rgba(219, 68, 55, 0.12)' }]}>
                    <Ionicons name="logo-google" size={20} color="#DB4437" />
                  </View>
                  <View style={{ marginLeft: 14, flex: 1 }}>
                    <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: '700', includeFontPadding: false }}>
                      Sign in with Google
                    </MixedText>
                    <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2, includeFontPadding: false }}>
                      Sync song favorites, Bible favorites & highlights
                    </MixedText>
                  </View>
                </View>
                {isSigningIn ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
                )}
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  Alert.alert(
                    'Sign Out',
                    'Switch back to Guest Mode? Your synced data remains safely saved in your Google account.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Sign Out', style: 'destructive', onPress: () => signOutGoogle() },
                    ]
                  );
                }}
                style={[styles.cardRow, isAdmin && { borderBottomWidth: 1, borderBottomColor: colors.border }]}
              >
                <View style={styles.rowLeft}>
                  <View style={[styles.themeIconCircle, { backgroundColor: 'rgba(255, 69, 58, 0.12)' }]}>
                    <Ionicons name="log-out-outline" size={20} color="#FF453A" />
                  </View>
                  <View style={{ marginLeft: 14 }}>
                    <MixedText style={{ color: '#FF453A', fontSize: typography.body.fontSize, fontWeight: '700', includeFontPadding: false }}>
                      Sign Out (Switch to Guest)
                    </MixedText>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
              </TouchableOpacity>
            )}

            {/* Admin Panel Link (Only visible to the 3 authorized Admin Gmail IDs) */}
            {isAdmin && (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  navigation.navigate('AdminPanel');
                }}
                style={styles.cardRow}
              >
                <View style={styles.rowLeft}>
                  <View style={[styles.themeIconCircle, { backgroundColor: 'rgba(0, 240, 255, 0.14)' }]}>
                    <Ionicons name="shield-checkmark" size={20} color={colors.primary} />
                  </View>
                  <View style={{ marginLeft: 14 }}>
                    <MixedText style={{ color: colors.primary, fontSize: typography.body.fontSize, fontWeight: '700', includeFontPadding: false }}>
                      Admin Panel
                    </MixedText>
                    <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2, includeFontPadding: false }}>
                      Manage Zoom Meetings & App Notifications
                    </MixedText>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.primary} />
              </TouchableOpacity>
            )}
          </View>

          <MixedText style={[styles.sectionTitle, { color: colors.primary, fontSize: typography.h2.fontSize, includeFontPadding: false }]}>APPEARANCE & FEEL</MixedText>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            
            {/* Theme Mode Row */}
            <View style={[styles.cardRow, { borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 14 }]}>
              <View style={styles.rowLeft}>
                <View style={[styles.themeIconCircle, { backgroundColor: isDark ? 'rgba(255, 215, 0, 0.12)' : 'rgba(217, 119, 6, 0.12)' }]}>
                  <Ionicons name={isDark ? "moon" : "sunny"} size={22} color={isDark ? "#FFD700" : "#D97706"} />
                </View>
                <View style={{ marginLeft: 14 }}>
                  <MixedText style={[styles.rowText, { color: colors.text, fontSize: typography.body.fontSize, marginLeft: 0, fontWeight: '700', includeFontPadding: false }]}>
                    {isDark ? 'Dark Mode' : 'Day Mode'}
                  </MixedText>
                  <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2, fontFamily: 'Tamil003', includeFontPadding: false }}>
                    {isDark ? 'இருண்ட பயன்முறை' : 'பகல் பயன்முறை'}
                  </MixedText>
                </View>
              </View>

              {/* Day / Dark Switcher Controls */}
              <View style={[styles.themeSegmentContainer, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#E2E8F0', borderColor: colors.border }]}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    if (isDark) {
                      if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      setTheme('light');
                    }
                  }}
                  style={[
                    styles.themeSegmentBtn,
                    !isDark && [styles.themeSegmentActive, { backgroundColor: colors.primary }]
                  ]}
                >
                  <Ionicons name="sunny" size={15} color={!isDark ? '#FFFFFF' : colors.subtext} style={{ marginRight: 4 }} />
                  <MixedText style={{ color: !isDark ? '#FFFFFF' : colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: 'bold', includeFontPadding: false }}>
                    Day
                  </MixedText>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    if (!isDark) {
                      if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      setTheme('dark');
                    }
                  }}
                  style={[
                    styles.themeSegmentBtn,
                    isDark && [styles.themeSegmentActive, { backgroundColor: colors.primary }]
                  ]}
                >
                  <Ionicons name="moon" size={15} color={isDark ? '#000000' : colors.subtext} style={{ marginRight: 4 }} />
                  <MixedText style={{ color: isDark ? '#000000' : colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: 'bold', includeFontPadding: false }}>
                    Dark
                  </MixedText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Haptic Feedback Row */}
            <View style={styles.cardRow}>
              <View style={styles.rowLeft}>
                <View style={[styles.themeIconCircle, { backgroundColor: colors.glow }]}>
                  <Ionicons name="phone-portrait-outline" size={20} color={colors.primary} />
                </View>
                <View style={{ marginLeft: 14 }}>
                  <MixedText style={[styles.rowText, { color: colors.text, fontSize: typography.body.fontSize, marginLeft: 0, fontWeight: '500', includeFontPadding: false }]}>Haptic Feedback</MixedText>
                  <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2, includeFontPadding: false }}>Touch vibrations</MixedText>
                </View>
              </View>
              <Switch value={hapticsEnabled} onValueChange={toggleHaptics} trackColor={{ false: isDark ? '#3A3D45' : '#CBD5E1', true: colors.primary }} thumbColor={'#fff'} />
            </View>
          </View>

          <MixedText style={[styles.sectionTitle, { color: colors.primary, marginTop: 30, fontSize: typography.h2.fontSize, includeFontPadding: false }]}>GLOBAL APP TEXT SIZE</MixedText>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, paddingVertical: 20 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <MixedText style={{ color: colors.subtext, fontSize: typography.body.fontSize, includeFontPadding: false }}>App Font Size: {appFontSize}</MixedText>
              
              <TouchableOpacity
                onPress={() => {
                  if (hapticsEnabled) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  restoreDefaultTextSettings();
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: colors.glow,
                  borderColor: colors.primary,
                  borderWidth: 1,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 12,
                }}
              >
                <Ionicons name="refresh" size={14} color={colors.primary} />
                <MixedText style={{ color: colors.primary, fontSize: typography.subtext.fontSize, fontWeight: 'bold', marginLeft: 5, includeFontPadding: false }}>Reset</MixedText>
              </TouchableOpacity>
            </View>
            <Slider minimumValue={12} maximumValue={24} step={1} value={appFontSize} onValueChange={setAppFontSize} minimumTrackTintColor={colors.primary} maximumTrackTintColor={colors.border} />
          </View>

          <MixedText style={[styles.sectionTitle, { color: colors.primary, marginTop: 30, fontSize: typography.h2.fontSize, includeFontPadding: false }]}>FONT & TYPOGRAPHY</MixedText>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, paddingHorizontal: 0 }]}>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setFontPicker({ language: 'tamil' });
              }}
              style={[styles.fontCompactRow, { borderBottomWidth: 1, borderBottomColor: colors.border }]}
            >
              <View style={styles.fontCompactHeader}>
                <Text style={[styles.fontCompactTag, { color: colors.subtext }]}>TAMIL FONT</Text>
                <View style={styles.fontCompactNameWrap}>
                  <Text style={[styles.fontCompactName, { color: colors.primary }]} numberOfLines={1}>
                    {resolvedFonts.masterTamil.name}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.subtext} style={{ marginLeft: 4 }} />
                </View>
              </View>
              <Text
                style={{
                  fontFamily: tamilPreviewFace.family,
                  color: colors.text,
                  fontSize: 18,
                  includeFontPadding: false,
                }}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                யேசு கிறிஸ்து உங்களை நேசிக்கிறார்
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setFontPicker({ language: 'english' });
              }}
              style={[styles.fontCompactRow, { borderBottomWidth: 1, borderBottomColor: colors.border }]}
            >
              <View style={styles.fontCompactHeader}>
                <Text style={[styles.fontCompactTag, { color: colors.subtext }]}>ENGLISH FONT</Text>
                <View style={styles.fontCompactNameWrap}>
                  <Text style={[styles.fontCompactName, { color: colors.primary }]} numberOfLines={1}>
                    {resolvedFonts.masterEnglish.name}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.subtext} style={{ marginLeft: 4 }} />
                </View>
              </View>
              <Text
                style={{
                  fontFamily: englishPreviewFace.family,
                  fontWeight: englishPreviewFace.syntheticBold ? 'bold' : 'normal',
                  fontStyle: englishPreviewFace.syntheticItalic ? 'italic' : 'normal',
                  color: colors.text,
                  fontSize: 20,
                  includeFontPadding: false,
                }}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                God Bless You
              </Text>
            </TouchableOpacity>

            <View style={styles.fontActionBar}>
              <TouchableOpacity
                activeOpacity={0.75}
                style={styles.fontActionBtn}
                onPress={() => {
                  if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setShowFontSettings(true);
                }}
              >
                <Ionicons name="options-outline" size={17} color={colors.primary} />
                <MixedText style={{ color: colors.text, fontSize: typography.subtext.fontSize, fontWeight: '600', marginLeft: 7, includeFontPadding: false }}>
                  Customise Sections
                </MixedText>
              </TouchableOpacity>

              <View style={[styles.fontActionDivider, { backgroundColor: colors.border }]} />

              <TouchableOpacity
                activeOpacity={0.75}
                style={styles.fontResetBtn}
                onPress={() => {
                  if (hapticsEnabled) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                  Alert.alert(
                    'Reset Fonts?',
                    'Restore the original Tamil003 / Tamil008 / Tinos fonts and default section styles.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Reset', style: 'destructive', onPress: resetFontSettings },
                    ]
                  );
                }}
              >
                <Ionicons name="refresh" size={16} color="#FF3B30" />
                <MixedText style={{ color: '#FF3B30', fontSize: typography.subtext.fontSize, fontWeight: '600', marginLeft: 5, includeFontPadding: false }}>
                  Reset
                </MixedText>
              </TouchableOpacity>
            </View>
          </View>

          <MixedText style={[styles.sectionTitle, { color: colors.primary, marginTop: 30, fontSize: typography.h2.fontSize, includeFontPadding: false }]}>MANAGE STORAGE</MixedText>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, paddingHorizontal: 0 }]}>
            <TouchableOpacity 
              style={[styles.cardRow, { paddingHorizontal: 20 }]} 
              onPress={() => {
                if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setShowStorageModal(true);
              }}
            >
              <View style={styles.rowLeft}>
                <Ionicons name="server-outline" size={24} color={colors.text} />
                <MixedText style={[styles.rowText, { color: colors.text, fontSize: typography.body.fontSize, includeFontPadding: false }]}>Downloaded Databases</MixedText>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
            </TouchableOpacity>
          </View>

        </ScrollView>
      </SafeAreaView>

      <Modal visible={showStorageModal} animationType="slide" transparent={true} onRequestClose={() => setShowStorageModal(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          <BlurView intensity={isDark ? 50 : 80} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFillObject} />
          <View style={[styles.modalSheet, { backgroundColor: isDark ? '#12161E' : '#FFFFFF', borderColor: colors.border }]}>
            
            <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
              <View style={{ width: 34 }} />
              <MixedText style={{ color: colors.text, fontSize: typography.h1.fontSize, fontWeight: 'bold', includeFontPadding: false }}>Manage Storage</MixedText>
              <TouchableOpacity onPress={() => { if (hapticsEnabled) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setShowStorageModal(false); }} style={{ padding: 5 }}>
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>
            
            <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }} showsVerticalScrollIndicator={false}>
              
              {renderAccordionHeader('Deep Study Tools', 'tools', toolsCount)}
              {expandedSection === 'tools' && (
                <View style={styles.accordionContent}>
                  <View style={[styles.versionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                      <Ionicons name="library" size={24} color={isStudyDownloaded ? colors.primary : colors.subtext} style={{ marginRight: 15 }} />
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold', includeFontPadding: false }}>Bible Verse Explanations</MixedText>
                      </View>
                    </View>
                    {isStudyDownloaded ? (
                      <TouchableOpacity onPress={() => confirmDelete('study_package')} style={{ padding: 10, backgroundColor: 'rgba(255,59,48,0.1)', borderRadius: 10 }}>
                        <Ionicons name="trash" size={20} color="#FF3B30" />
                      </TouchableOpacity>
                    ) : (
                      <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, fontStyle: 'italic', includeFontPadding: false }}>Not Downloaded</MixedText>
                    )}
                  </View>

                  <View style={[styles.versionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                      <Ionicons name="layers" size={24} color={isConcordanceDownloaded ? colors.primary : colors.subtext} style={{ marginRight: 15 }} />
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold', includeFontPadding: false }}>Strong's Concordance</MixedText>
                      </View>
                    </View>
                    {isConcordanceDownloaded ? (
                      <TouchableOpacity onPress={() => confirmDelete(CONCORDANCE_FILE)} style={{ padding: 10, backgroundColor: 'rgba(255,59,48,0.1)', borderRadius: 10 }}>
                        <Ionicons name="trash" size={20} color="#FF3B30" />
                      </TouchableOpacity>
                    ) : (
                      <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, fontStyle: 'italic', includeFontPadding: false }}>Not Downloaded</MixedText>
                    )}
                  </View>
                </View>
              )}

              {renderAccordionHeader('EGW Books', 'egw', downloadedEGWBooks.length)}
              {expandedSection === 'egw' && (
                <View style={styles.accordionContent}>
                  {downloadedEGWBooks.length === 0 ? (
                    <MixedText style={[styles.emptyText, { color: colors.subtext, fontSize: typography.body.fontSize, includeFontPadding: false }]}>No EGW Books downloaded yet.</MixedText>
                  ) : (
                    downloadedEGWBooks.map((book) => (
                      <View key={book.id} style={[styles.versionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: 10 }}>
                          <Ionicons name={book.icon || "book"} size={24} color={colors.primary} style={{ marginRight: 15 }} />
                          <View style={{ flex: 1 }}>
                            <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold', includeFontPadding: false }} numberOfLines={1}>{book.title_english}</MixedText>
                            <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 2, includeFontPadding: false }} numberOfLines={1}>{book.title_tamil}</MixedText>
                          </View>
                        </View>
                        <TouchableOpacity onPress={() => confirmDeleteEgwBook(book)} style={{ padding: 10, backgroundColor: 'rgba(255,59,48,0.1)', borderRadius: 10 }}>
                          <Ionicons name="trash" size={20} color="#FF3B30" />
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                </View>
              )}

              {renderAccordionHeader('Monthly Magazine', 'mag', downloadedMagazines.length)}
              {expandedSection === 'mag' && (
                <View style={styles.accordionContent}>
                  {downloadedMagazines.length === 0 ? (
                    <MixedText style={[styles.emptyText, { color: colors.subtext, fontSize: typography.body.fontSize, includeFontPadding: false }]}>No magazines downloaded yet.</MixedText>
                  ) : (
                    downloadedMagazines.map((item) => (
                      <View key={item} style={[styles.versionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: 10 }}>
                          <Ionicons name="document-text" size={24} color={colors.primary} style={{ marginRight: 15 }} />
                          <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold', includeFontPadding: false }} numberOfLines={1}>{getDisplayName(item)}</MixedText>
                        </View>
                        <TouchableOpacity onPress={() => confirmDelete(item)} style={{ padding: 10, backgroundColor: 'rgba(255,59,48,0.1)', borderRadius: 10 }}>
                          <Ionicons name="trash" size={20} color="#FF3B30" />
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                </View>
              )}

              {renderAccordionHeader('Bible Versions', 'bibles', downloadedBibles.length)}
              {expandedSection === 'bibles' && (
                <View style={styles.accordionContent}>
                  {downloadedBibles.length === 0 ? (
                    <MixedText style={[styles.emptyText, { color: colors.subtext, fontSize: typography.body.fontSize, includeFontPadding: false }]}>No extra Bible versions downloaded.</MixedText>
                  ) : (
                    downloadedBibles.map((item) => (
                      <View key={item} style={[styles.versionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                          <Ionicons name="book" size={24} color={colors.primary} style={{ marginRight: 15 }} />
                          <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold', includeFontPadding: false }}>{getDisplayName(item)}</MixedText>
                        </View>
                        <TouchableOpacity onPress={() => confirmDelete(item)} style={{ padding: 10, backgroundColor: 'rgba(255,59,48,0.1)', borderRadius: 10 }}>
                          <Ionicons name="trash" size={20} color="#FF3B30" />
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                </View>
              )}

              {renderAccordionHeader('Dictionaries', 'dicts', downloadedDicts.length)}
              {expandedSection === 'dicts' && (
                <View style={styles.accordionContent}>
                  {downloadedDicts.length === 0 ? (
                    <MixedText style={[styles.emptyText, { color: colors.subtext, fontSize: typography.body.fontSize, includeFontPadding: false }]}>No dictionaries downloaded yet.</MixedText>
                  ) : (
                    downloadedDicts.map((item) => (
                      <View key={item} style={[styles.versionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: 10 }}>
                          <Ionicons name="library" size={24} color={colors.primary} style={{ marginRight: 15 }} />
                          <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold', includeFontPadding: false }} numberOfLines={1}>{getDisplayName(item)}</MixedText>
                        </View>
                        <TouchableOpacity onPress={() => confirmDelete(item)} style={{ padding: 10, backgroundColor: 'rgba(255,59,48,0.1)', borderRadius: 10 }}>
                          <Ionicons name="trash" size={20} color="#FF3B30" />
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                </View>
              )}

            </ScrollView>
          </View>
        </View>
      </Modal>

      <FontSettingsModal
        visible={showFontSettings}
        onClose={() => setShowFontSettings(false)}
      />

      {/* Edit Name Modal (Works for Guest & Google Login Mode) */}
      <Modal visible={showEditNameModal} transparent statusBarTranslucent animationType="fade" onRequestClose={() => setShowEditNameModal(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.82)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: colors.cardSolid, borderRadius: 22, borderWidth: 1, borderColor: colors.border, padding: 20 }}>
            <MixedText style={{ color: colors.text, fontSize: typography.h2.fontSize, fontWeight: 'bold' }}>
              Edit Your Name
            </MixedText>
            <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize, marginTop: 4 }}>
              {authMode === 'google' ? 'Updates across all devices signed in with your Google account' : 'Updates your display name on this device'}
            </MixedText>
            <TextInput
              style={{
                marginTop: 14,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 11,
                color: colors.text,
                backgroundColor: isDark ? '#0D1724' : '#F8FAFC',
                fontSize: 16,
              }}
              placeholder="Enter your name"
              placeholderTextColor={colors.subtext}
              value={tempNameInput}
              onChangeText={setTempNameInput}
              autoFocus
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
              <TouchableOpacity
                onPress={() => setShowEditNameModal(false)}
                style={{ paddingVertical: 10, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1, borderColor: colors.border }}
              >
                <MixedText style={{ color: colors.subtext, fontWeight: 'bold' }}>Cancel</MixedText>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={savingName || !tempNameInput.trim()}
                onPress={async () => {
                  setSavingName(true);
                  await updateUserName(tempNameInput.trim());
                  setSavingName(false);
                  setShowEditNameModal(false);
                }}
                style={{
                  paddingVertical: 10,
                  paddingHorizontal: 18,
                  borderRadius: 10,
                  backgroundColor: tempNameInput.trim() ? colors.primary : colors.border,
                }}
              >
                <MixedText style={{ color: isDark ? '#000' : '#FFF', fontWeight: 'bold' }}>
                  {savingName ? 'Saving...' : 'Save'}
                </MixedText>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <FontPickerModal
        visible={!!fontPicker}
        language={fontPicker?.language || 'tamil'}
        selectedId={
          fontPicker?.language === 'english'
            ? fontSettings.masterEnglish
            : fontSettings.masterTamil
        }
        onSelect={(fontId) => {
          if (fontId) setMasterFont(fontPicker?.language || 'tamil', fontId);
          setFontPicker(null);
        }}
        onClose={() => setFontPicker(null)}
        allowInherit={false}
        title={
          fontPicker?.language === 'english'
            ? 'App English Font'
            : 'App Tamil Font'
        }
      />

    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { padding: 20, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  headerTitle: { fontWeight: '900' },
  sectionTitle: { fontWeight: 'bold', letterSpacing: 1, marginBottom: 10, marginLeft: 5 },
  card: { borderRadius: 20, borderWidth: 1, paddingHorizontal: 20, overflow: 'hidden' },
  cardRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 15 },
  rowLeft: { flexDirection: 'row', alignItems: 'center' },
  rowText: { marginLeft: 15, fontWeight: '500' },
  fontCompactRow: { paddingHorizontal: 16, paddingVertical: 12 },
  fontCompactHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  fontCompactTag: { fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  fontCompactNameWrap: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, marginLeft: 10 },
  fontCompactName: { fontSize: 12, fontWeight: '600' },
  fontActionBar: { flexDirection: 'row', alignItems: 'center' },
  fontActionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 12 },
  fontActionDivider: { width: 1, height: 18 },
  fontResetBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 18 },
  themeIconCircle: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
  themeSegmentContainer: { flexDirection: 'row', borderRadius: 14, padding: 3, borderWidth: 1 },
  themeSegmentBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 11 },
  themeSegmentActive: { elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.2, shadowRadius: 2 },
  modalSheet: { width: '100%', height: '70%', borderTopLeftRadius: 30, borderTopRightRadius: 30, borderWidth: 1, overflow: 'hidden' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1 },
  
  // Accordion Styles
  accordionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 15, borderRadius: 14, borderWidth: 1, marginTop: 10, marginBottom: 5 },
  accordionContent: { paddingBottom: 10, paddingTop: 5 },
  emptyText: { textAlign: 'center', marginVertical: 10, fontStyle: 'italic' },
  versionCard: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderWidth: 1, borderRadius: 12, marginBottom: 8 }
});