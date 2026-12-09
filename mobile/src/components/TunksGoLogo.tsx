import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { COLORS, FONTS } from '../theme';

export function TunksGoLogo({
  size = 44,
  light = false,
  showText = true,
  stacked = false,
  subtitle = 'Move Smarter. Live Better.',
}: {
  size?: number;
  light?: boolean;
  showText?: boolean;
  stacked?: boolean;
  subtitle?: string;
}) {
  const fill = light ? '#FFFFFF' : COLORS.primary;
  const inner = light ? COLORS.primary : '#FFFFFF';

  return (
    <View style={[styles.row, stacked && styles.stacked]}>
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Path
          d="M32 4C18.745 4 8 14.745 8 28c0 16.5 24 32 24 32s24-15.5 24-32C56 14.745 45.255 4 32 4z"
          fill={fill}
        />
        <Path
          d="M24 42l8-18 8 18"
          stroke={inner}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <Circle cx={32} cy={20} r={4.5} fill={inner} />
      </Svg>
      {showText && (
        <View style={stacked ? { marginTop: 6, alignItems: 'center' } : { marginLeft: 10 }}>
          <Text
            style={[
              styles.title,
              stacked && styles.stackedTitle,
              { color: light ? '#FFFFFF' : COLORS.text },
            ]}
          >
            TunksGo
          </Text>
          {subtitle ? (
            <Text style={[styles.sub, { color: light ? 'rgba(255,255,255,0.85)' : COLORS.textMuted }]}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  stacked: { flexDirection: 'column', alignItems: 'center' },
  title: { fontSize: 22, fontWeight: '800', fontFamily: FONTS.extraBold, letterSpacing: -0.4 },
  stackedTitle: { fontSize: 18, letterSpacing: 0.4, textTransform: 'uppercase' },
  sub: { fontSize: 12, fontWeight: '500', fontFamily: FONTS.medium, marginTop: 1 },
});

