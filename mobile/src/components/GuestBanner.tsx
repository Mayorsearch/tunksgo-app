import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS } from '../theme';
import { useApp } from '../context/AppContext';

export function GuestBanner() {
  const { isGuest, activeMode, exitGuestMode } = useApp();
  if (!isGuest) return null;

  return (
    <View style={styles.bar}>
      <View style={styles.left}>
        <Ionicons name="flask-outline" size={14} color="#FFFFFF" />
        <Text style={styles.text}>
          GUEST MODE • {activeMode === 'driver' ? 'Driver Demo' : 'Passenger Demo'}
        </Text>
      </View>
      <TouchableOpacity onPress={exitGuestMode} style={styles.exitBtn} accessibilityRole="button">
        <Text style={styles.exitText}>Exit Guest</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: COLORS.secondary,
    paddingHorizontal: 14,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  left: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  text: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', fontFamily: FONTS.extraBold, letterSpacing: 0.6 },
  exitBtn: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  exitText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
});

