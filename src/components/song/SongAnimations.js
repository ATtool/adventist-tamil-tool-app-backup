import { useRef, useCallback } from 'react';
import { Animated, Easing, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const DEFAULT_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 };
const PRESS_RETENTION = { top: 24, bottom: 24, left: 24, right: 24 };

// Fast, responsive scale-on-press wrapper used by song list cards and buttons.
export const ScalePressable = ({
  children,
  onPress,
  style,
  scaleTo = 0.96,
  hitSlop = DEFAULT_HIT_SLOP,
  disabled = false,
}) => {
  const scale = useRef(new Animated.Value(1)).current;

  const handlePressIn = useCallback(() => {
    Animated.timing(scale, {
      toValue: scaleTo,
      duration: 55,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [scale, scaleTo]);

  const handlePressOut = useCallback(() => {
    Animated.timing(scale, {
      toValue: 1,
      duration: 90,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [scale]);

  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <Pressable
        disabled={disabled}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={onPress}
        hitSlop={hitSlop}
        pressRetentionOffset={PRESS_RETENTION}
        style={({ pressed }) => (pressed && !disabled ? { opacity: 0.85 } : null)}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
};

// Heart button with a snappy pop animation, used to toggle song favourites.
export const AnimatedHeart = ({ isFavorite, onPress, inactiveColor, activeColor, size = 26 }) => {
  const scale = useRef(new Animated.Value(1)).current;

  const handlePress = useCallback(() => {
    onPress?.();
    Animated.sequence([
      Animated.timing(scale, { toValue: 1.32, duration: 80, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, speed: 36, bounciness: 10, useNativeDriver: true }),
    ]).start();
  }, [onPress, scale]);

  return (
    <Pressable
      onPress={handlePress}
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      pressRetentionOffset={PRESS_RETENTION}
      style={{ padding: 8 }}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Ionicons name={isFavorite ? 'heart' : 'heart-outline'} size={size} color={isFavorite ? activeColor : inactiveColor} />
      </Animated.View>
    </Pressable>
  );
};
