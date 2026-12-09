import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Animated,
  LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';

export function ModeSwitcher({ compact = false }: { compact?: boolean }) {
  const { activeMode, switchMode, switchingMode } = useApp();
  const [trackWidth, setTrackWidth] = useState(0);
  const slideAnim = useRef(new Animated.Value(activeMode === 'driver' ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(slideAnim, {
      toValue: activeMode === 'driver' ? 1 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [activeMode, slideAnim]);

  const onTrackLayout = (e: LayoutChangeEvent) => {
    setTrackWidth(e.nativeEvent.layout.width);
  };

  const padding = 3;
  const thumbWidth = trackWidth > 0 ? (trackWidth - padding * 2) / 2 : 0;
  const translateX = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, thumbWidth],
  });

  return (
    <View
      style={[styles.track, compact && styles.trackCompact]}
      onLayout={onTrackLayout}
      accessibilityRole="tablist"
    >
      {thumbWidth > 0 && (
        <Animated.View
          style={[
            styles.thumb,
            {
              width: thumbWidth,
              transform: [{ translateX }],
            },
          ]}
        />
      )}

      <TouchableOpacity
        style={styles.segment}
        onPress={() => activeMode !== 'passenger' && switchMode('passenger')}
        disabled={switchingMode}
        activeOpacity={0.85}
        accessibilityRole="tab"
        accessibilityState={{ selected: activeMode === 'passenger' }}
        accessibilityLabel="Passenger mode"
      >
        <Ionicons
          name="person"
          size={compact ? 14 : 15}
          color={activeMode === 'passenger' ? '#FFFFFF' : COLORS.textMuted}
        />
        <Text
          style={[
            styles.label,
            compact && styles.labelCompact,
            activeMode === 'passenger' && styles.labelActive,
          ]}
          numberOfLines={1}
        >
          Passenger
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.segment}
        onPress={() => activeMode !== 'driver' && switchMode('driver')}
        disabled={switchingMode}
        activeOpacity={0.85}
        accessibilityRole="tab"
        accessibilityState={{ selected: activeMode === 'driver' }}
        accessibilityLabel="Driver mode"
      >
        {switchingMode ? (
          <ActivityIndicator
            size="small"
            color={activeMode === 'driver' ? '#FFFFFF' : COLORS.primary}
          />
        ) : (
          <Ionicons
            name="car-sport"
            size={compact ? 14 : 15}
            color={activeMode === 'driver' ? '#FFFFFF' : COLORS.textMuted}
          />
        )}
        <Text
          style={[
            styles.label,
            compact && styles.labelCompact,
            activeMode === 'driver' && styles.labelActive,
          ]}
          numberOfLines={1}
        >
          Driver
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: '#EFEBF8',
    borderRadius: RADIUS.pill,
    padding: 3,
    borderWidth: 1,
    borderColor: '#E0D8F3',
    position: 'relative',
    minHeight: 42,
    alignItems: 'center',
  },
  trackCompact: {
    minHeight: 38,
  },
  thumb: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primary,
    ...SHADOW,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 10,
    zIndex: 1,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: FONTS.bold,
    color: COLORS.textMuted,
    letterSpacing: -0.1,
  },
  labelCompact: {
    fontSize: 12,
  },
  labelActive: {
    color: '#FFFFFF',
  },
});
