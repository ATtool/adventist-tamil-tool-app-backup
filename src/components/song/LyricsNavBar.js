import { useEffect, useRef } from 'react';
import { View, Pressable, Animated, StyleSheet, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

// Favourite button stays recognisably "red" in every theme.
const FAV_RED = '#FF3B30';

function NavButton({
  icon,
  onPress,
  disabled = false,
  active = false,
  favStyle = false,
  accent,
  colors,
  surface,
  borderColor,
  accessibilityLabel,
  accessibilityState,
}) {
  const iconColor = active
    ? '#FFFFFF'
    : disabled
    ? (colors?.subtext || '#8E94A3')
    : favStyle
    ? FAV_RED
    : accent;

  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      hitSlop={14}
      pressRetentionOffset={{ top: 20, bottom: 20, left: 20, right: 20 }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: active ? FAV_RED : surface,
          borderColor: active ? FAV_RED : borderColor,
        },
        pressed && !disabled && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
    >
      <Ionicons name={icon} size={21} color={iconColor} />
    </Pressable>
  );
}

/**
 * Compact Previous / Favourite / Next controls that float over the lyrics
 * card. Buttons are fully opaque so they stay legible on top of lyrics.
 */
export default function LyricsNavBar({
  canGoPrev = true,
  canGoNext = true,
  onPrevious,
  onNext,
  isFavorite = false,
  onToggleFavorite,
  colors,
  isDark = false,
  accent,
  style,
}) {
  const safeAccent = accent || colors?.primary || '#00F0FF';
  const surface = colors?.cardSolid || colors?.card || (isDark ? '#12161E' : '#FFFFFF');
  const borderColor = colors?.border || (isDark ? 'rgba(255,255,255,0.10)' : '#E2E8F0');

  // A quick pop whenever the song is added to / removed from favourites.
  const favScale = useRef(new Animated.Value(1)).current;
  const firstFavRender = useRef(true);
  useEffect(() => {
    if (firstFavRender.current) {
      firstFavRender.current = false;
      return;
    }
    favScale.setValue(0.8);
    Animated.spring(favScale, {
      toValue: 1,
      friction: 4,
      tension: 170,
      useNativeDriver: true,
    }).start();
  }, [favScale, isFavorite]);

  return (
    <View pointerEvents="box-none" style={[styles.root, style]}>
      <View pointerEvents="box-none" style={styles.row}>
        <NavButton
          icon="chevron-back"
          onPress={onPrevious}
          disabled={!canGoPrev}
          accent={safeAccent}
          colors={colors}
          surface={surface}
          borderColor={borderColor}
          accessibilityLabel="Previous song"
          accessibilityState={{ disabled: !canGoPrev }}
        />

        <Animated.View style={{ transform: [{ scale: favScale }] }}>
          <NavButton
            icon={isFavorite ? 'heart' : 'heart-outline'}
            onPress={onToggleFavorite}
            disabled={!onToggleFavorite}
            active={isFavorite}
            favStyle
            accent={safeAccent}
            colors={colors}
            surface={surface}
            borderColor={borderColor}
            accessibilityLabel={isFavorite ? 'Remove from favourites' : 'Add to favourites'}
            accessibilityState={{ selected: isFavorite }}
          />
        </Animated.View>

        <NavButton
          icon="chevron-forward"
          onPress={onNext}
          disabled={!canGoNext}
          accent={safeAccent}
          colors={colors}
          surface={surface}
          borderColor={borderColor}
          accessibilityLabel="Next song"
          accessibilityState={{ disabled: !canGoNext }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 14,
    alignItems: 'center',
    zIndex: 40,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  button: {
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
  pressed: {
    transform: [{ scale: 0.92 }],
  },
});
