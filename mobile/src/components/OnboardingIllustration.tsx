import React from 'react';
import { View, StyleSheet, Image } from 'react-native';
import Svg, { Path, Circle, Rect, G } from 'react-native-svg';
import { COLORS } from '../theme';

const HERO_IMAGE = require('../../assets/onboarding_hero.png');

export function OnboardingIllustration({ slide }: { slide: number }) {
  if (slide === 0) {
    return (
      <View style={styles.wrap}>
        <Image source={HERO_IMAGE} style={styles.heroImg} resizeMode="cover" />
      </View>
    );
  }

  if (slide === 1) {
    // Slide 2: One App • Rides + Courier + Driver Switch
    return (
      <View style={styles.wrap}>
        <Svg width="100%" height="176" viewBox="0 0 320 176">
          <Rect x="0" y="0" width="320" height="176" rx="22" fill="#F2ECFC" />
          {/* Curved route connecting Passenger Ride & Courier */}
          <Path
            d="M72 92 C122 34, 198 34, 248 92"
            stroke={COLORS.primary}
            strokeWidth="3.5"
            strokeDasharray="7 6"
            fill="none"
          />

          {/* Left Card: Ride */}
          <G transform="translate(28, 66)">
            <Rect x="0" y="0" width="114" height="84" rx="18" fill="#FFFFFF" stroke="#E2D8F7" strokeWidth="1.5" />
            <Circle cx="57" cy="34" r="20" fill="#EDE7FA" />
            <Path
              d="M42 39 L46 29 C47 26 50 25 57 25 C64 25 67 26 68 29 L72 39 Z"
              fill={COLORS.primary}
            />
            <Circle cx="48" cy="42" r="4" fill="#171321" />
            <Circle cx="66" cy="42" r="4" fill="#171321" />
            <Rect x="28" y="62" width="58" height="8" rx="4" fill="#6926D9" opacity="0.2" />
          </G>

          {/* Center Swap Pill */}
          <G transform="translate(140, 26)">
            <Circle cx="20" cy="20" r="20" fill={COLORS.primary} />
            <Path
              d="M12 16 H27 M23 12 L27 16 L23 20 M28 24 H13 M17 20 L13 24 L17 28"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </G>

          {/* Right Card: Courier */}
          <G transform="translate(178, 66)">
            <Rect x="0" y="0" width="114" height="84" rx="18" fill="#FFFFFF" stroke="#E2D8F7" strokeWidth="1.5" />
            <Circle cx="57" cy="34" r="20" fill="#DCFCE7" />
            {/* Parcel Cube */}
            <Path
              d="M44 28 L57 21 L70 28 L70 42 L57 49 L44 42 Z"
              fill={COLORS.success}
            />
            <Path d="M44 28 L57 35 L70 28 M57 35 L57 49" stroke="#FFFFFF" strokeWidth="2" fill="none" />
            <Rect x="28" y="62" width="58" height="8" rx="4" fill={COLORS.success} opacity="0.25" />
          </G>
        </Svg>
      </View>
    );
  }

  // Slide 3: Verified Safety, Live GPS Tracking & PIN Protection
  return (
    <View style={styles.wrap}>
      <Svg width="100%" height="176" viewBox="0 0 320 176">
        <Rect x="0" y="0" width="320" height="176" rx="22" fill="#F2ECFC" />
        {/* Radar / GPS rings */}
        <Circle cx="160" cy="88" r="68" fill="#6926D9" opacity="0.07" />
        <Circle cx="160" cy="88" r="48" fill="#6926D9" opacity="0.12" />

        {/* Shield Badge */}
        <Path
          d="M160 28 L208 46 V88 C208 119 187 142 160 152 C133 142 112 119 112 88 V46 Z"
          fill={COLORS.primary}
        />
        <Path
          d="M160 36 L200 51 V87 C200 113 182 133 160 142 C138 133 120 113 120 87 V51 Z"
          fill={COLORS.secondary}
          opacity="0.45"
        />
        {/* Checkmark */}
        <Path
          d="M142 88 L155 101 L180 74"
          stroke="#FFFFFF"
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />

        {/* Floating Live Badge Left */}
        <G transform="translate(22, 54)">
          <Rect x="0" y="0" width="76" height="32" rx="16" fill="#FFFFFF" />
          <Circle cx="16" cy="16" r="5" fill={COLORS.success} />
          <Rect x="28" y="12" width="34" height="8" rx="4" fill="#171321" opacity="0.2" />
        </G>

        {/* Floating Live Badge Right */}
        <G transform="translate(222, 98)">
          <Rect x="0" y="0" width="76" height="32" rx="16" fill="#FFFFFF" />
          <Circle cx="16" cy="16" r="5" fill={COLORS.primary} />
          <Rect x="28" y="12" width="34" height="8" rx="4" fill="#171321" opacity="0.2" />
        </G>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    marginBottom: 16,
    overflow: 'hidden',
    borderRadius: 22,
    backgroundColor: '#F7F4FC',
  },
  heroImg: {
    width: '100%',
    height: 210,
  },
});

