import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';

interface AccountDrawerModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenSaved: () => void;
  onOpenSafety: () => void;
}

export function AccountDrawerModal({
  visible,
  onClose,
  onOpenSaved,
  onOpenSafety,
}: AccountDrawerModalProps) {
  const navigation = useNavigation<any>();
  const { user, activeMode, switchMode, switchingMode, currency } = useApp();

  const items = [
    { label: 'Profile', icon: 'person-outline' as const, onPress: () => navigation.navigate('Account') },
    {
      label: 'Payment',
      icon: 'wallet-outline' as const,
      meta: `${currency.symbol}${Number(user?.passenger_wallet_balance || 0).toLocaleString()}`,
      onPress: () => navigation.navigate('Wallet'),
    },
    { label: 'Order history', icon: 'time-outline' as const, onPress: () => navigation.navigate('Activity') },
    { label: 'Saved places', icon: 'bookmark-outline' as const, onPress: onOpenSaved },
    { label: 'Promotions', icon: 'pricetag-outline' as const, meta: 'BANJUL20', onPress: () => navigation.navigate('Home') },
    { label: 'Safety', icon: 'shield-checkmark-outline' as const, onPress: onOpenSafety },
    { label: 'Settings', icon: 'settings-outline' as const, onPress: () => navigation.navigate('Account') },
    { label: 'Support', icon: 'help-circle-outline' as const, onPress: () => navigation.navigate('Account') },
  ];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <SafeAreaView style={styles.drawer}>
          <View style={styles.topRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{user?.full_name || 'TunksGo Rider'}</Text>
              <View style={styles.ratingRow}>
                <Ionicons name="star" size={14} color={COLORS.primary} />
                <Text style={styles.ratingText}>{user?.rating_avg || '5.0'}</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={COLORS.ink} />
            </TouchableOpacity>
          </View>

          <View style={styles.verifyBanner}>
            <Ionicons name="shield-checkmark-outline" size={18} color={COLORS.primary} />
            <Text style={styles.verifyBannerText}>
              {user?.email_verified ? 'Identity verified • The Gambia 🇬🇲' : 'Complete verification in Account'}
            </Text>
          </View>

          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
            <View style={styles.groupCard}>
              {items.map((it, idx) => (
                <TouchableOpacity
                  key={it.label}
                  style={[styles.row, idx === items.length - 1 && { borderBottomWidth: 0 }]}
                  onPress={() => {
                    onClose();
                    it.onPress();
                  }}
                >
                  <Ionicons name={it.icon} size={20} color={COLORS.ink} />
                  <Text style={styles.rowText}>{it.label}</Text>
                  {it.meta ? <Text style={styles.rowMeta}>{it.meta}</Text> : null}
                  <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          <TouchableOpacity
            style={styles.driverModeBtn}
            disabled={switchingMode}
            onPress={() => {
              onClose();
              switchMode(activeMode === 'driver' ? 'passenger' : 'driver');
            }}
          >
            <Ionicons name="car-sport" size={18} color="#FFFFFF" />
            <Text style={styles.driverModeText}>
              {activeMode === 'driver' ? 'Passenger mode' : 'Driver mode'}
            </Text>
          </TouchableOpacity>
        </SafeAreaView>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(20,23,26,0.42)' },
  drawer: {
    width: '82%',
    maxWidth: 340,
    backgroundColor: COLORS.surfaceWarm,
    padding: 16,
    gap: 12,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 20, fontFamily: FONTS.extraBold, color: COLORS.ink },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  ratingText: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.ink },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F2ECFC',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  verifyBannerText: { flex: 1, fontSize: 12, fontFamily: FONTS.semiBold, color: COLORS.secondary },
  groupCard: {
    backgroundColor: COLORS.background,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
    ...SHADOW,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  rowText: { flex: 1, fontSize: 15, fontFamily: FONTS.semiBold, color: COLORS.ink },
  rowMeta: { fontSize: 12, fontFamily: FONTS.bold, color: COLORS.primary },
  driverModeBtn: {
    height: 52,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  driverModeText: { color: '#FFFFFF', fontSize: 15, fontFamily: FONTS.bold },
});
