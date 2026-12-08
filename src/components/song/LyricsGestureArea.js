import React, { useRef, useState, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import {
  View,
  Animated,
  Easing,
  StyleSheet,
  Dimensions,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import MixedText from '../MixedText.js';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Distance from either screen edge that is left untouched so the OS
// back-swipe navigation keeps working normally.
const EDGE_SAFE = 40;
// How far a finger must travel before we decide the gesture is horizontal.
const AXIS_SLOP = 8;
// Distance / speed needed to commit a song change. Kept fairly low so the
// gesture feels instant instead of "slow".
const SWIPE_DISTANCE = Math.min(84, SCREEN_WIDTH * 0.17);
const SWIPE_VELOCITY = 0.35; // pixels per millisecond
const DOUBLE_TAP_DELAY = 320;

const LyricsGestureArea = forwardRef(function LyricsGestureArea({
  children,
  enabled = true,
  canGoPrev = false,
  canGoNext = false,
  onPrevious,
  onNext,
  isFavorite = false,
  onToggleFavorite,
  colors,
  isDark = false,
  accent,
  style,
}, ref) {
  const panX = useRef(new Animated.Value(0)).current;
  const transitionOpacity = useRef(new Animated.Value(1)).current;
  const hintGate = useRef(new Animated.Value(1)).current;
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(2)).current;

  const [toast, setToast] = useState(null);
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const lastTapRef = useRef(0);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const gesture = useRef({
    active: false,
    edge: false,
    axis: null, // null | 'horizontal' | 'vertical'
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startTime: 0,
    samples: [],
  }).current;

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const safeAccent = accent || colors?.primary || '#00F0FF';
  const surface = colors?.cardSolid || colors?.card || (isDark ? '#12161E' : '#FFFFFF');
  const borderColor = colors?.border || (isDark ? 'rgba(255,255,255,0.10)' : '#E2E8F0');
  const textColor = colors?.text || (isDark ? '#FFFFFF' : '#0F172A');

  // ── 2D depth: the lyrics sheet follows the finger, slightly scales down and
  // tilts like a card being flicked away, then springs back into place.
  const dragOpacity = panX.interpolate({
    inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH],
    outputRange: [0.55, 1, 0.55],
    extrapolate: 'clamp',
  });

  const sheetScale = panX.interpolate({
    inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH],
    outputRange: [0.955, 1, 0.955],
    extrapolate: 'clamp',
  });

  const sheetRotate = panX.interpolate({
    inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH],
    outputRange: ['-1.1deg', '0deg', '1.1deg'],
    extrapolate: 'clamp',
  });

  // ── Directional hint pills that glide in as the sheet is dragged.
  const prevOpacity = panX.interpolate({
    inputRange: [0, 26, SWIPE_DISTANCE],
    outputRange: [0, 0.15, 1],
    extrapolate: 'clamp',
  });
  const prevScale = panX.interpolate({
    inputRange: [0, SWIPE_DISTANCE],
    outputRange: [0.78, 1],
    extrapolate: 'clamp',
  });
  const prevTranslate = panX.interpolate({
    inputRange: [0, SWIPE_DISTANCE],
    outputRange: [-20, 0],
    extrapolate: 'clamp',
  });

  const nextOpacity = panX.interpolate({
    inputRange: [-SWIPE_DISTANCE, -26, 0],
    outputRange: [1, 0.15, 0],
    extrapolate: 'clamp',
  });
  const nextScale = panX.interpolate({
    inputRange: [-SWIPE_DISTANCE, 0],
    outputRange: [1, 0.78],
    extrapolate: 'clamp',
  });
  const nextTranslate = panX.interpolate({
    inputRange: [-SWIPE_DISTANCE, 0],
    outputRange: [0, 20],
    extrapolate: 'clamp',
  });

  const toastScale = toastOpacity.interpolate({
    inputRange: [0, 1],
    outputRange: [0.86, 1],
  });
  const toastTranslateY = toastOpacity.interpolate({
    inputRange: [0, 1],
    outputRange: [16, 0],
  });

  const burstOpacity = burst.interpolate({
    inputRange: [0, 0.15, 1.5, 2],
    outputRange: [0, 1, 1, 0],
    extrapolate: 'clamp',
  });
  const burstScale = burst.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [0.35, 1.15, 1.5],
    extrapolate: 'clamp',
  });
  const burstTranslateY = burst.interpolate({
    inputRange: [0, 2],
    outputRange: [0, -70],
    extrapolate: 'clamp',
  });

  const springBack = useCallback(() => {
    // Timing instead of a spring: the old spring overshot and kept wobbling
    // for over a second, which read as the whole card shaking. This settles
    // cleanly and quickly.
    panX.stopAnimation();
    Animated.timing(panX, {
      toValue: 0,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [panX]);

  const completeSwipe = useCallback(
    (direction) => {
      // direction: +1 = next song, -1 = previous song
      busyRef.current = true;
      const outX = direction > 0 ? -SCREEN_WIDTH : SCREEN_WIDTH;

      Animated.parallel([
        Animated.timing(panX, {
          toValue: outX,
          duration: 145,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(transitionOpacity, {
          toValue: 0,
          duration: 135,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(hintGate, {
          toValue: 0,
          duration: 120,
          useNativeDriver: true,
        }),
      ]).start(() => {
        // The reader may have been closed mid-swipe. Never navigate in that
        // case — just restore the sheet to its resting state.
        if (!enabledRef.current) {
          panX.setValue(0);
          transitionOpacity.setValue(1);
          hintGate.setValue(1);
          busyRef.current = false;
          return;
        }

        if (direction > 0) onNext?.();
        else onPrevious?.();

        // Let React commit the new song before sliding the fresh sheet in.
        requestAnimationFrame(() => {
          panX.setValue(direction > 0 ? SCREEN_WIDTH * 0.3 : -SCREEN_WIDTH * 0.3);
          Animated.timing(panX, {
            toValue: 0,
            duration: 200,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start();
          Animated.timing(transitionOpacity, {
            toValue: 1,
            duration: 200,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start(() => {
            hintGate.setValue(1);
            // Release the lock as soon as the page is readable so the user can
            // chain another swipe without waiting for the spring to settle.
            busyRef.current = false;
          });
        });
      });
    },
    [panX, transitionOpacity, hintGate, onNext, onPrevious]
  );

  const handleFavorite = useCallback(() => {
    if (!onToggleFavorite) return;
    const added = !isFavorite;
    onToggleFavorite();

    setToast(added ? 'added' : 'removed');

    toastOpacity.setValue(0);
    Animated.sequence([
      Animated.spring(toastOpacity, {
        toValue: 1,
        friction: 7,
        tension: 100,
        useNativeDriver: true,
      }),
      Animated.delay(620),
      Animated.timing(toastOpacity, {
        toValue: 0,
        duration: 220,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished && mountedRef.current) setToast(null);
    });

    burst.setValue(0);
    Animated.sequence([
      Animated.spring(burst, {
        toValue: 1,
        friction: 5,
        tension: 130,
        useNativeDriver: true,
      }),
      Animated.timing(burst, {
        toValue: 2,
        duration: 430,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [burst, isFavorite, onToggleFavorite, toastOpacity]);

  // Button taps swap the song instantly. Transforming the whole lyrics sheet
  // while its text is re-laid out made the card visibly shake on device, so the
  // button path is animation-free: reset any in-flight motion to neutral, swap
  // the song, and let the fresh lyrics appear already settled.
  const quickNavigate = useCallback(
    (direction) => {
      // Ignore taps while a swipe transition is still running so the same
      // gesture can never advance two songs at once.
      if (!enabledRef.current || busyRef.current) return;
      if (direction > 0 ? !canGoNext : !canGoPrev) return;

      panX.stopAnimation();
      panX.setValue(0);
      transitionOpacity.stopAnimation();
      transitionOpacity.setValue(1);

      if (direction > 0) onNext?.();
      else onPrevious?.();
    },
    [canGoNext, canGoPrev, onNext, onPrevious, panX, transitionOpacity]
  );

  // Let the on-screen buttons reuse the favourite burst / toast animation
  // and the quick slide transition used by swipes.
  useImperativeHandle(
    ref,
    () => ({
      goPrev: () => quickNavigate(-1),
      goNext: () => quickNavigate(1),
      toggleFavorite: () => handleFavorite(),
    }),
    [quickNavigate, handleFavorite]
  );

  const handleTouchStart = useCallback(
    (event) => {
      if (!enabledRef.current || busyRef.current) {
        gesture.active = false;
        return;
      }

      // Ignore pinch / multi-finger touches — only single-finger swipes are
      // interpreted as song navigation.
      if (event.nativeEvent.touches && event.nativeEvent.touches.length > 1) {
        gesture.active = false;
        gesture.axis = 'vertical';
        springBack();
        return;
      }

      const { pageX, pageY } = event.nativeEvent;
      const now = Date.now();

      panX.stopAnimation();
      panX.setValue(0);

      gesture.active = true;
      gesture.edge = pageX < EDGE_SAFE || pageX > SCREEN_WIDTH - EDGE_SAFE;
      gesture.axis = null;
      gesture.startX = pageX;
      gesture.startY = pageY;
      gesture.lastX = pageX;
      gesture.lastY = pageY;
      gesture.startTime = now;
      gesture.samples = [{ x: pageX, t: now }];
    },
    [gesture, panX, springBack]
  );

  const handleTouchMove = useCallback(
    (event) => {
      if (!gesture.active || gesture.edge || busyRef.current) return;

      if (event.nativeEvent.touches && event.nativeEvent.touches.length > 1) {
        gesture.active = false;
        gesture.axis = 'vertical';
        springBack();
        return;
      }

      const { pageX, pageY } = event.nativeEvent;
      const dx = pageX - gesture.startX;
      const dy = pageY - gesture.startY;

      if (!gesture.axis) {
        if (Math.abs(dx) < AXIS_SLOP && Math.abs(dy) < AXIS_SLOP) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.15) {
          gesture.axis = 'horizontal';
        } else {
          // Vertical scroll wins — stop tracking this touch entirely.
          gesture.axis = 'vertical';
          return;
        }
      }
      if (gesture.axis !== 'horizontal') return;

      let offset = dx;
      const blocked = (dx > 0 && !canGoPrev) || (dx < 0 && !canGoNext);
      if (blocked) offset *= 0.24; // rubber-band at the ends of the list

      const max = SCREEN_WIDTH * 0.92;
      if (offset > max) offset = max;
      if (offset < -max) offset = -max;

      panX.setValue(offset);

      const now = Date.now();
      gesture.lastX = pageX;
      gesture.lastY = pageY;
      gesture.samples.push({ x: pageX, t: now });
      if (gesture.samples.length > 8) gesture.samples.shift();
    },
    [gesture, panX, canGoPrev, canGoNext]
  );

  const handleTouchEnd = useCallback(
    (event) => {
      if (!gesture.active) return;
      gesture.active = false;

      if (!enabledRef.current) {
        springBack();
        return;
      }

      if (busyRef.current || gesture.edge) {
        if (!busyRef.current) springBack();
        return;
      }

      const native = event.nativeEvent || {};
      const now = Date.now();
      const endX = Number.isFinite(native.pageX) ? native.pageX : gesture.lastX;
      const endY = Number.isFinite(native.pageY) ? native.pageY : gesture.lastY;
      const dx = endX - gesture.startX;
      const dy = endY - gesture.startY;
      const elapsed = now - gesture.startTime;

      // ── Tap / double-tap ──
      if (gesture.axis !== 'horizontal') {
        if (
          gesture.axis === null &&
          Math.abs(dx) < 12 &&
          Math.abs(dy) < 12 &&
          elapsed < 320
        ) {
          if (now - lastTapRef.current < DOUBLE_TAP_DELAY) {
            lastTapRef.current = 0;
            handleFavorite();
          } else {
            lastTapRef.current = now;
          }
        }
        return;
      }

      // A horizontal swipe is not part of a tap sequence.
      lastTapRef.current = 0;

      // Velocity from the most recent ~100 ms of movement, so a quick flick
      // commits even if the total distance is short.
      const recent = gesture.samples.filter((sample) => now - sample.t <= 100);
      const from = recent[0] || gesture.samples[0] || { x: endX, t: now };
      const dt = Math.max(1, now - from.t);
      const velocity = (endX - from.x) / dt;

      const wantsNext =
        canGoNext && (dx < -SWIPE_DISTANCE || velocity < -SWIPE_VELOCITY);
      const wantsPrev =
        canGoPrev && (dx > SWIPE_DISTANCE || velocity > SWIPE_VELOCITY);

      if (wantsNext) {
        completeSwipe(1);
      } else if (wantsPrev) {
        completeSwipe(-1);
      } else {
        springBack();
      }
    },
    [
      gesture,
      canGoPrev,
      canGoNext,
      completeSwipe,
      handleFavorite,
      springBack,
    ]
  );

  const handleTouchCancel = useCallback(() => {
    gesture.active = false;
    if (!busyRef.current) springBack();
  }, [gesture, springBack]);

  const touchProps = {
    onTouchStart: handleTouchStart,
    onTouchMove: handleTouchMove,
    onTouchEnd: handleTouchEnd,
    onTouchCancel: handleTouchCancel,
  };

  const child = React.Children.only(children);

  return (
    <View style={[styles.root, style]}>
      <Animated.View style={[styles.fill, { opacity: transitionOpacity }]}>
        <Animated.View
          style={[
            styles.fill,
            {
              opacity: dragOpacity,
              transform: [
                { translateX: panX },
                { scale: sheetScale },
                { rotate: sheetRotate },
              ],
            },
          ]}
        >
          {React.cloneElement(child, touchProps)}
        </Animated.View>
      </Animated.View>

      <Animated.View
        pointerEvents="none"
        style={[styles.hintLayer, { opacity: hintGate }]}
      >
        {canGoPrev && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.hint,
              styles.hintLeft,
              {
                backgroundColor: surface,
                borderColor,
                opacity: prevOpacity,
                transform: [{ translateX: prevTranslate }, { scale: prevScale }],
              },
            ]}
          >
            <Ionicons name="chevron-back" size={20} color={safeAccent} />
            <MixedText
              style={[styles.hintLabel, { color: textColor }]}
              numberOfLines={1}
            >
              PREVIOUS
            </MixedText>
          </Animated.View>
        )}

        {canGoNext && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.hint,
              styles.hintRight,
              {
                backgroundColor: surface,
                borderColor,
                opacity: nextOpacity,
                transform: [{ translateX: nextTranslate }, { scale: nextScale }],
              },
            ]}
          >
            <MixedText
              style={[styles.hintLabel, { color: textColor }]}
              numberOfLines={1}
            >
              NEXT
            </MixedText>
            <Ionicons name="chevron-forward" size={20} color={safeAccent} />
          </Animated.View>
        )}
      </Animated.View>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.burst,
          {
            opacity: burstOpacity,
            transform: [{ translateY: burstTranslateY }, { scale: burstScale }],
          },
        ]}
      >
        <Ionicons
          name={toast === 'removed' ? 'heart-dislike' : 'heart'}
          size={72}
          color={safeAccent}
        />
      </Animated.View>

      {toast && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.toast,
            {
              backgroundColor: surface,
              borderColor,
              opacity: toastOpacity,
              transform: [
                { translateY: toastTranslateY },
                { scale: toastScale },
              ],
            },
          ]}
        >
          <Ionicons
            name={toast === 'added' ? 'heart' : 'heart-dislike-outline'}
            size={20}
            color={safeAccent}
          />
          <MixedText style={[styles.toastLabel, { color: textColor }]}>
            {toast === 'added' ? 'Added to favorites' : 'Removed from favorites'}
          </MixedText>
        </Animated.View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1 },
  hintLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 20,
  },
  hint: {
    position: 'absolute',
    top: '44%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 22,
    borderWidth: 1,
    zIndex: 20,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.18,
        shadowRadius: 14,
      },
      android: { elevation: 6 },
    }),
  },
  hintLeft: { left: 14 },
  hintRight: { right: 14 },
  hintLabel: {
    fontSize: 12,
    letterSpacing: 1.2,
    marginHorizontal: 6,
  },
  burst: {
    position: 'absolute',
    top: '36%',
    alignSelf: 'center',
    zIndex: 25,
  },
  toast: {
    position: 'absolute',
    bottom: 72,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 24,
    borderWidth: 1,
    zIndex: 30,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.22,
        shadowRadius: 16,
      },
      android: { elevation: 8 },
    }),
  },
  toastLabel: {
    fontSize: 13,
    marginLeft: 8,
  },
});

export default LyricsGestureArea;
