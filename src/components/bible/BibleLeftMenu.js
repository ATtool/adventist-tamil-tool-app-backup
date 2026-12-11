import MixedText from '../MixedText.js';
import React, { useState, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Modal, Animated, Dimensions, ScrollView, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import Slider from '@react-native-community/slider';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { useSettings } from '../../context/SettingsContext';
import { useDownloads } from '../../context/DownloadContext';
import booksData from '../../data/books.json'; 
import { querySync, executeRunSync, closeDatabase } from '../../utils/DatabaseManager';
import { dbPath, ensureDbDirectory } from '../../utils/dbPaths';
import { pushBibleDataToCloud } from '../../utils/CloudSyncService';

const { width } = Dimensions.get('window');

const VERSIONS = [
  { id: 'AMP', name: 'Amplified Bible', url: 'https://drive.google.com/uc?export=download&id=1a-WZVLodq52U4jBWlySTxdwbughOKN8Q' },
  { id: 'CSB', name: 'Christian Standard Bible', url: 'https://drive.google.com/uc?export=download&id=1CDcPeHjnigch-9Rn5wyIMfw-Fp_hhiF1' },
  { id: 'ESV', name: 'English Standard Version', url: 'https://drive.google.com/uc?export=download&id=1T9mwzC-msvfNttjtcnKrXzOZUATmlc_8' },
  { id: 'LSB', name: 'Legacy Standard Bible', url: 'https://drive.google.com/uc?export=download&id=1TL_OvmpEicyS0HZzF8HEDtyEwTq0WdPE' },
  { id: 'NIV', name: 'New International Version', url: 'https://drive.google.com/uc?export=download&id=1BhFsInDK5EVEH0N-XrDXBoC8PAL4XARS' },
  { id: 'NKJV', name: 'New King James Version', url: 'https://drive.google.com/uc?export=download&id=1rk6aVTG6mb6O7mIajcpy2j8Oam1OUGHC' },
  { id: 'NLT', name: 'New Living Translation', url: 'https://drive.google.com/uc?export=download&id=1nIbvZYfUs66r9P-GUKgRxB9a0yiNOCdX' }
];

export default function BibleLeftMenu({ visible, onClose, onJumpToVerse, onDataChange }) {
  const { colors, isDark, hapticsEnabled, bibleLanguage, setBibleLanguage, activeEnglishVersion, setActiveEnglishVersion, bibleFontSize, setBibleFontSize, bibleLineHeight, setBibleLineHeight, bibleLetterSpacing, setBibleLetterSpacing, restoreDefaultTextSettings, typography } = useSettings();
  const { tasks, startDownload, cancelDownload, clearTaskError } = useDownloads();

  const [isModalVisible, setIsModalVisible] = useState(false); // Added for smooth exit animation
  const [activeView, setActiveView] = useState('main'); 
  const [downloadedDBs, setDownloadedDBs] = useState([]);
  const [myFavorites, setMyFavorites] = useState([]);

  // Animation Refs
  const slideAnim = React.useRef(new Animated.Value(-width)).current;
  const fadeAnim = React.useRef(new Animated.Value(0)).current; // Added for background fade

  useEffect(() => {
    if (visible) {
      setIsModalVisible(true);
      checkDownloadedVersions();
      fetchUserData();
      // Smooth Entrance
      Animated.parallel([
        Animated.spring(slideAnim, { toValue: 0, friction: 9, tension: 60, useNativeDriver: true }),
        Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true })
      ]).start();
    } else {
      // Smooth Exit
      Animated.parallel([
        Animated.timing(slideAnim, { toValue: -width, duration: 250, useNativeDriver: true }),
        Animated.timing(fadeAnim, { toValue: 0, duration: 250, useNativeDriver: true })
      ]).start(() => {
        setIsModalVisible(false);
        setActiveView('main');
      });
    }
  }, [visible]);

  function triggerHaptic(style = Haptics.ImpactFeedbackStyle.Light) {
    if (hapticsEnabled) Haptics.impactAsync(style);
  }

  function closeMenu() { triggerHaptic(); onClose(); }

  function getBookName(id) {
    const book = booksData.find(b => b.id === id);
    return book ? (bibleLanguage === 'english' ? book.name_en : book.name_ta) : '';
  }

  async function checkDownloadedVersions() {
    try {
      const sqliteDirectory = await ensureDbDirectory();
      const files = await FileSystem.readDirectoryAsync(sqliteDirectory);
      const FILES_TO_HIDE = ['bible_concordance.db', 'easton_ebd2.db', 'smith_bibledict.db', 'hastings_dict_bible.db', 'hitchcock_bible_names.db'];
      const filteredFiles = files.filter((f) => f.endsWith('.db') && !FILES_TO_HIDE.includes(f));
      setDownloadedDBs(filteredFiles);
    } catch (e) { console.log(e); }
  }

  useEffect(() => {
    let anyCompleted = false;
    for (const v of VERSIONS) {
      const taskId = `bible:${v.id}`;
      const task = tasks[taskId];
      if (!task) continue;
      if (task.status === 'completed') {
        anyCompleted = true;
      } else if (task.status === 'error' && task.error) {
        Alert.alert('Download Failed', task.error || 'Check your internet connection.');
        clearTaskError(taskId);
      }
    }
    if (anyCompleted) {
      triggerHaptic(Haptics.NotificationFeedbackType.Success);
      checkDownloadedVersions();
    }
  }, [tasks, clearTaskError]);

  function fetchUserData() {
    try {
      if (activeView === 'favorites' || visible) {
        const favs = querySync('UserData.db', `SELECT * FROM favorites ORDER BY id DESC`, []) || [];
        setMyFavorites(favs);
      }
    } catch (e) {}
  }

  function deleteFavorite(id) {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    try {
      executeRunSync('UserData.db', `DELETE FROM favorites WHERE id = ?`, [id]);
      fetchUserData();
      pushBibleDataToCloud();
      if (onDataChange) onDataChange(); 
    } catch (e) {}
  }

  async function downloadVersion(version) {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const sqliteDir = await ensureDbDirectory();
      await startDownload({
        id: `bible:${version.id}`,
        title: `${version.name} (${version.id})`,
        screenName: 'Bible',
        steps: [
          {
            url: version.url,
            destUri: dbPath(version.id + '.db'),
            dirUri: sqliteDir,
            fileType: 'sqlite',
            minBytes: 100000,
            label: `Downloading ${version.id}...`,
          },
        ],
        onBeforeStart: async () => {
          closeDatabase(`${version.id}.db`);
        },
      });
    } catch (e) {
      Alert.alert('Download Failed', 'Check your internet.');
    }
  }

  function confirmCancelVersion(version) {
    Alert.alert(
      'Cancel Download?',
      `Stop downloading ${version.name}?`,
      [
        { text: 'Keep Downloading', style: 'cancel' },
        { text: 'Cancel', style: 'destructive', onPress: () => cancelDownload(`bible:${version.id}`) },
      ]
    );
  }

  async function deleteVersion(versionId) {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Heavy);
    try {
      const uri = dbPath(versionId + '.db');
      await FileSystem.deleteAsync(uri, { idempotent: true });
      if (activeEnglishVersion === versionId) setActiveEnglishVersion('KJV'); 
      await checkDownloadedVersions();
    } catch (e) {}
  }

  function renderHeader(title, showBack = true) {
    return (
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        {showBack ? (
          <TouchableOpacity onPress={() => { triggerHaptic(); setActiveView('main'); }} style={[styles.iconBtn, { width: 40 }]}>
            <Ionicons name="arrow-back" size={24} color={colors.text} />
          </TouchableOpacity>
        ) : <View style={{ width: 40 }} />}
        
        <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 10 }}>
          <MixedText numberOfLines={1} adjustsFontSizeToFit style={{ color: colors.primary, fontSize: typography.h1.fontSize, fontWeight: '900' }}>{title}</MixedText>
        </View>

        <TouchableOpacity onPress={closeMenu} style={[styles.iconBtn, { width: 40, alignItems: 'flex-end' }]}>
          <Ionicons name="close" size={24} color={colors.text} />
        </TouchableOpacity>
      </View>
    );
  }

  function renderMenuItem(icon, title, viewTarget) {
    return (
      <TouchableOpacity style={[styles.menuItem, { borderBottomColor: colors.border }]} onPress={() => { triggerHaptic(); setActiveView(viewTarget); }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}><Ionicons name={icon} size={24} color={colors.subtext} style={{ marginRight: 15 }} /><MixedText style={{ color: colors.text, fontSize: typography.title.fontSize, fontWeight: 'bold' }}>{title}</MixedText></View>
        <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
      </TouchableOpacity>
    );
  }

  function handleBackRequest() {
    if (activeView !== 'main') {
      triggerHaptic();
      setActiveView('main');
      return;
    }
    closeMenu();
  }

  return (
    <Modal visible={isModalVisible} transparent animationType="none" onRequestClose={handleBackRequest}>
      <View style={styles.overlay}>
        {/* Animated Background Overlay */}
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: fadeAnim }]}>
          <TouchableOpacity style={StyleSheet.absoluteFill} onPress={closeMenu} activeOpacity={1}>
            <BlurView intensity={isDark ? 50 : 20} tint="dark" style={StyleSheet.absoluteFillObject} />
          </TouchableOpacity>
        </Animated.View>

        {/* Animated Sliding Menu */}
        <Animated.View style={[styles.panel, { backgroundColor: colors.background, borderRightColor: colors.border, transform: [{ translateX: slideAnim }] }]}>
          
          {activeView === 'main' && (
            <View style={{ flex: 1 }}>
              {renderHeader('Bible Tools', false)}
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={{ paddingVertical: 10 }}>
                  {renderMenuItem('language', 'Language & Versions', 'language')}
                  {renderMenuItem('cloud-download', 'Download Bible Versions', 'downloads')}
                  {renderMenuItem('heart', 'My Favorites', 'favorites')}
                  {renderMenuItem('text', 'Display Settings', 'display')}
                </View>
              </ScrollView>
            </View>
          )}

          {activeView === 'language' && (
            <View style={{ flex: 1 }}>{renderHeader('Language')}
              <ScrollView contentContainerStyle={{ padding: 20 }}>
                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: 'bold', marginBottom: 15, textTransform: 'uppercase' }}>Reading Mode</MixedText>
                {['tamil', 'english', 'both'].map((lang) => (
                  <TouchableOpacity key={lang} style={[styles.optionCard, { backgroundColor: colors.card, borderColor: bibleLanguage === lang ? colors.primary : colors.border }]} onPress={() => { triggerHaptic(); setBibleLanguage(lang); }}>
                    <MixedText style={{ color: bibleLanguage === lang ? colors.primary : colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold', textTransform: 'capitalize' }}>{lang === 'both' ? 'Parallel (Tamil & English)' : lang}</MixedText>
                    {bibleLanguage === lang && <Ionicons name="checkmark-circle" size={24} color={colors.primary} />}
                  </TouchableOpacity>
                ))}

                {(bibleLanguage === 'english' || bibleLanguage === 'both') && (
                  <>
                    <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: 'bold', marginTop: 30, marginBottom: 15, textTransform: 'uppercase' }}>Active English Version</MixedText>
                    {['KJV', ...VERSIONS.map(ver => ver.id).filter(id => downloadedDBs.includes(`${id}.db`))].map((v) => (
                      <TouchableOpacity key={v} style={[styles.optionCard, { backgroundColor: colors.card, borderColor: activeEnglishVersion === v ? colors.primary : colors.border }]} onPress={() => { triggerHaptic(); setActiveEnglishVersion(v); }}>
                        <MixedText style={{ color: activeEnglishVersion === v ? colors.primary : colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold' }}>{v}</MixedText>
                        {activeEnglishVersion === v && <Ionicons name="checkmark-circle" size={24} color={colors.primary} />}
                      </TouchableOpacity>
                    ))}
                  </>
                )}
              </ScrollView>
            </View>
          )}

          {activeView === 'downloads' && (
            <View style={{ flex: 1 }}>{renderHeader('Downloads')}
              <ScrollView contentContainerStyle={{ padding: 20 }}>
                <View style={{ backgroundColor: 'rgba(48, 209, 88, 0.1)', padding: 12, borderRadius: 12, marginBottom: 14 }}>
                  <MixedText style={{ color: '#30D158', fontSize: typography.caption.fontSize, fontWeight: '600', textAlign: 'center' }}>
                    Background safe: You can close this menu, switch apps, or turn off your screen while downloading.
                  </MixedText>
                </View>
                {VERSIONS.map((v) => {
                  const isDownloaded = downloadedDBs.includes(`${v.id}.db`);
                  const task = tasks[`bible:${v.id}`];
                  const isQueued = task?.status === 'queued';
                  const isDownloading =
                    isQueued || task?.status === 'downloading' || task?.status === 'verifying';
                  const progressPct = Math.round((task?.progress || 0) * 100);
                  return (
                    <View key={v.id} style={[styles.downloadCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <MixedText style={{ color: colors.text, fontSize: typography.body.fontSize, fontWeight: 'bold' }}>{v.name}</MixedText>
                        <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize }}>{v.id}</MixedText>
                        {isDownloading && (
                          <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: 8, overflow: 'hidden' }}>
                            <View style={{ height: '100%', backgroundColor: colors.primary, width: `${Math.max(progressPct, 2)}%` }} />
                          </View>
                        )}
                      </View>
                      {isDownloading ? (
                        <TouchableOpacity onPress={() => confirmCancelVersion(v)} style={{ alignItems: 'center', paddingHorizontal: 8, paddingVertical: 6 }}>
                          <MixedText style={{ color: colors.primary, fontWeight: 'bold' }}>
                            {isQueued ? 'Queued' : task?.status === 'verifying' ? 'Checking...' : `${progressPct}%`}
                          </MixedText>
                          <MixedText style={{ color: colors.subtext, fontSize: typography.caption.fontSize }}>Cancel</MixedText>
                        </TouchableOpacity>
                      ) : isDownloaded ? (
                        <TouchableOpacity onPress={() => deleteVersion(v.id)} style={{ padding: 10, backgroundColor: 'rgba(255,59,48,0.1)', borderRadius: 10 }}><Ionicons name="trash" size={20} color="#FF3B30" /></TouchableOpacity>
                      ) : (
                        <TouchableOpacity onPress={() => downloadVersion(v)} style={{ padding: 10, backgroundColor: colors.glow, borderRadius: 10 }}><Ionicons name="download" size={20} color={colors.primary} /></TouchableOpacity>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {activeView === 'display' && (
            <View style={{ flex: 1 }}>{renderHeader('Display')}
              <ScrollView contentContainerStyle={{ padding: 20 }}>
                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: 'bold', marginBottom: 15, textTransform: 'uppercase' }}>Text Size: {bibleFontSize}</MixedText>
                <Slider minimumValue={14} maximumValue={40} step={1} value={bibleFontSize} onValueChange={setBibleFontSize} minimumTrackTintColor={colors.primary} maximumTrackTintColor={colors.border} />

                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: 'bold', marginTop: 30, marginBottom: 15, textTransform: 'uppercase' }}>Line Spacing: {bibleLineHeight}</MixedText>
                <Slider minimumValue={20} maximumValue={60} step={1} value={bibleLineHeight} onValueChange={setBibleLineHeight} minimumTrackTintColor={colors.primary} maximumTrackTintColor={colors.border} />

                <MixedText style={{ color: colors.subtext, fontSize: typography.subtext.fontSize, fontWeight: 'bold', marginTop: 30, marginBottom: 15, textTransform: 'uppercase' }}>Letter Spacing: {bibleLetterSpacing}</MixedText>
                <Slider minimumValue={0} maximumValue={5} step={0.5} value={bibleLetterSpacing} onValueChange={setBibleLetterSpacing} minimumTrackTintColor={colors.primary} maximumTrackTintColor={colors.border} />

                <TouchableOpacity style={[styles.optionCard, { justifyContent: 'center', backgroundColor: colors.glow, borderColor: colors.primary, marginTop: 40 }]} onPress={() => { triggerHaptic(Haptics.ImpactFeedbackStyle.Heavy); restoreDefaultTextSettings(); }}>
                  <Ionicons name="refresh" size={20} color={colors.primary} style={{ marginRight: 10 }} /><MixedText style={{ color: colors.primary, fontSize: typography.body.fontSize, fontWeight: 'bold' }}>Restore Default Settings</MixedText>
                </TouchableOpacity>
              </ScrollView>
            </View>
          )}

          {activeView === 'favorites' && (
            <View style={{ flex: 1 }}>{renderHeader('My Favorites')}
              <ScrollView contentContainerStyle={{ padding: 20 }}>
                {myFavorites.length === 0 && <MixedText style={{ color: colors.subtext, textAlign: 'center', marginTop: 20 }}>No favorites saved yet.</MixedText>}
                {myFavorites.map(f => (
                  <View key={f.id} style={[styles.userDataCard, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center' }]}>
                    <TouchableOpacity style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }} onPress={() => onJumpToVerse(f.book_id, f.chapter, f.verse)}>
                      <Ionicons name="heart" size={20} color="#FF3B30" style={{ marginRight: 10 }} />
                      <MixedText style={{ color: colors.text, fontWeight: 'bold', fontSize: typography.body.fontSize }}>
                        {getBookName(f.book_id)} {f.chapter}:{f.verse}
                      </MixedText>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => deleteFavorite(f.id)} style={{ padding: 5 }}><Ionicons name="trash" size={18} color="#FF3B30" /></TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            </View>
          )}

        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, flexDirection: 'row' },
  panel: { width: '85%', height: '100%', borderRightWidth: 1, paddingTop: 40 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 15, paddingBottom: 20, borderBottomWidth: 1 },
  iconBtn: { padding: 5 },
  menuItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1 },
  optionCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 15, borderWidth: 1, borderRadius: 15, marginBottom: 10 },
  downloadCard: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 15, borderWidth: 1, borderRadius: 15, marginBottom: 10 },
  userDataCard: { padding: 15, borderWidth: 1, borderRadius: 15, marginBottom: 10 }
});
