import MixedText from '../MixedText.js';
import React, { useEffect, useRef } from 'react';
import { TouchableOpacity, StyleSheet, Platform, Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSettings } from '../../context/SettingsContext';

// Kept at module scope so it is not re-created (and remounted) on every render.
const ActionBtn = ({ icon, text, onPress, highlight, isDark, colors, fontSize }) => {
  const btnColor = highlight ? '#FF3B30' : (isDark ? '#FFD700' : colors.primary);
  return (
    <TouchableOpacity style={styles.actionBtn} onPress={onPress} activeOpacity={0.65}>
      <Ionicons name={icon} size={24} color={btnColor} />
      <MixedText style={{ color: btnColor, fontSize, fontWeight: 'bold', marginTop: 6 }}>{text}</MixedText>
    </TouchableOpacity>
  );
};

export default function BibleActionBar({
  colors: propColors,
  isDark: propDark,
  selectedVerses,
  userFavorites,
  onCancel,
  onFavorite,
  onCrossRef,
  onShare,
  onConcordance,
  onExplanations
}) {
  const settings = useSettings();
  const colors = propColors || settings.colors;
  const isDark = propDark !== undefined ? propDark : settings.isDark;
  const typography = settings.typography;
  const slideAnim = useRef(new Animated.Value(14)).current;
  const fadeAnim = useRef(new Animated.Value(0.85)).current;

  useEffect(() => {
    if (selectedVerses.length > 0) {
      // Short and cheap: the bar used to feel laggy because of the spring plus
      // a BlurView mounting on every selection.
      Animated.parallel([
        Animated.timing(slideAnim, { toValue: 0, duration: 100, useNativeDriver: true }),
        Animated.timing(fadeAnim, { toValue: 1, duration: 100, useNativeDriver: true })
      ]).start();
    } else {
      // Reset while hidden so the next selection slides in again.
      slideAnim.setValue(14);
      fadeAnim.setValue(0.85);
    }
  }, [selectedVerses.length]);

  if (selectedVerses.length === 0) return null;

  const safeFavorites = userFavorites || [];
  const allFavorited = selectedVerses.every(v => safeFavorites.includes(v.verse));
  const fontSize = typography.caption.fontSize;

  return (
    <Animated.View style={[
      styles.floatingActionBar,
      {
        borderColor: colors.border,
        // Fully solid surface: the translucent version was hard to read.
        backgroundColor: isDark ? '#0B1826' : '#FFFFFF',
        shadowColor: isDark ? '#000' : '#888',
        shadowOpacity: isDark ? 0.35 : 0.15,
        opacity: fadeAnim,
        transform: [{ translateY: slideAnim }]
      }
    ]}>
      <ActionBtn icon="close-circle-outline" text="Cancel" onPress={onCancel} isDark={isDark} colors={colors} fontSize={fontSize} />

      <ActionBtn
        icon={allFavorited ? "heart" : "heart-outline"}
        text={allFavorited ? "Unfavorite" : "Favorite"}
        onPress={onFavorite}
        highlight={allFavorited}
        isDark={isDark}
        colors={colors}
        fontSize={fontSize}
      />

      {selectedVerses.length === 1 && (
        <>
          <ActionBtn icon="git-network-outline" text="Cross-Ref" onPress={onCrossRef} isDark={isDark} colors={colors} fontSize={fontSize} />
          <ActionBtn icon="search-outline" text="Concordance" onPress={onConcordance} isDark={isDark} colors={colors} fontSize={fontSize} />
          <ActionBtn icon="library-outline" text="Explanations" onPress={onExplanations} isDark={isDark} colors={colors} fontSize={fontSize} />
        </>
      )}

      <ActionBtn icon="share-social-outline" text="Share" onPress={onShare} isDark={isDark} colors={colors} fontSize={fontSize} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  floatingActionBar: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 110 : 85,
    left: 20, right: 20, borderRadius: 25, borderWidth: 1,
    flexDirection: 'row', justifyContent: 'space-around',
    paddingVertical: 15, overflow: 'hidden',
    shadowOffset: {width: 0, height: 4}, shadowRadius: 5, elevation: 10,
    zIndex: 100
  },
  actionBtn: { alignItems: 'center', flex: 1, paddingHorizontal: 2 },
});
