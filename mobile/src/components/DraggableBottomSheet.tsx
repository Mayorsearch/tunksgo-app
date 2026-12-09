import React, { useEffect, useRef } from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  View,
  useWindowDimensions,
  ViewStyle,
} from 'react-native';
import { COLORS, SHADOW } from '../theme';

interface DraggableBottomSheetProps {
  /** Snap heights as fractions of screen height (0..1), ascending e.g. [0.34, 0.58, 0.84]. */
  snapPoints?: number[];
  initialSnapIndex?: number;
  children: React.ReactNode;
  style?: ViewStyle;
}

/**
 * Smooth multi-snap draggable bottom sheet floating over a full-screen map.
 * Uses PanResponder + Animated.spring so dragging feels native on both iOS/Android and Web.
 */
export function DraggableBottomSheet({
  snapPoints = [0.36, 0.62, 0.84],
  initialSnapIndex = 0,
  children,
  style,
}: DraggableBottomSheetProps) {
  const { height: screenHeight } = useWindowDimensions();
  const heights = snapPoints.map((f) => Math.round(screenHeight * f));
  const minH = heights[0];
  const maxH = heights[heights.length - 1];
  const clampedIdx = Math.max(0, Math.min(heights.length - 1, initialSnapIndex));

  const sheetHeight = useRef(new Animated.Value(heights[clampedIdx])).current;
  const currentHeightRef = useRef(heights[clampedIdx]);
  const dragStartHeightRef = useRef(heights[clampedIdx]);

  useEffect(() => {
    const target = heights[clampedIdx];
    currentHeightRef.current = target;
    Animated.spring(sheetHeight, {
      toValue: target,
      useNativeDriver: false,
      damping: 22,
      stiffness: 210,
    }).start();
  }, [clampedIdx, screenHeight]);

  const snapToNearest = (rawHeight: number, vy: number) => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < heights.length; i++) {
      const dist = Math.abs(heights[i] - rawHeight);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (vy < -0.4 && bestIdx < heights.length - 1) bestIdx += 1;
    if (vy > 0.4 && bestIdx > 0) bestIdx -= 1;

    const target = heights[bestIdx];
    currentHeightRef.current = target;
    Animated.spring(sheetHeight, {
      toValue: target,
      useNativeDriver: false,
      damping: 22,
      stiffness: 220,
    }).start();
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 4,
      onPanResponderGrant: () => {
        dragStartHeightRef.current = currentHeightRef.current;
      },
      onPanResponderMove: (_, g) => {
        const next = Math.max(minH, Math.min(maxH, dragStartHeightRef.current - g.dy));
        currentHeightRef.current = next;
        sheetHeight.setValue(next);
      },
      onPanResponderRelease: (_, g) => {
        snapToNearest(currentHeightRef.current, g.vy);
      },
    })
  ).current;

  return (
    <Animated.View style={[styles.sheet, { height: sheetHeight }, style]}>
      <View {...panResponder.panHandlers} style={styles.handleArea}>
        <View style={styles.handlePill} />
      </View>
      <View style={styles.body}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  handleArea: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  handlePill: {
    width: 42,
    height: 4.5,
    borderRadius: 3,
    backgroundColor: '#D1D5DB',
  },
  body: {
    flex: 1,
    paddingHorizontal: 16,
  },
});

