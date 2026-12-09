import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';
import { api } from '../services/api';
import { formatCurrency } from '../config/country';
import { COURIER_STATUS_LABELS } from '../types/courier';

type ActivityFilter = 'all' | 'active' | 'rides' | 'courier' | 'completed' | 'cancelled';

export function ActivityScreen() {
  const {
    token,
    isGuest,
    guestHistory,
    courierHistory,
    activeRide,
    activeCourier,
    activeMode,
    currency,
  } = useApp();

  const [rides, setRides] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<ActivityFilter>('all');

  const load = async () => {
    if (isGuest) {
      setRides(guestHistory);
      return;
    }
    if (!token) return;
    setRefreshing(true);
    try {
      const res = await api(`/api/rides/history?mode=${activeMode}`, { token });
      setRides(res.rides || []);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    load();
  }, [token, isGuest, guestHistory, activeMode]);

  const combined = [
    ...(activeRide ? [{ ...activeRide, _kind: 'ride', _active: true }] : []),
    ...(activeCourier ? [{ ...activeCourier, _kind: 'courier', _active: true }] : []),
    ...rides.map((r) => ({ ...r, _kind: 'ride', _active: false })),
    ...courierHistory.map((c) => ({ ...c, _kind: 'courier', _active: false })),
  ];

  const completedCount = combined.filter(
    (x) => x.status === 'completed' || x.status === 'delivered'
  ).length;
  const activeCount = combined.filter((x) => x._active).length;

  const filtered = combined.filter((item) => {
    if (filter === 'active') return item._active;
    if (filter === 'rides') return item._kind === 'ride';
    if (filter === 'courier') return item._kind === 'courier';
    if (filter === 'completed') return item.status === 'completed' || item.status === 'delivered';
    if (filter === 'cancelled') return item.status === 'cancelled';
    return true;
  });

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
      >
        {/* Header & Summary Strip */}
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.title}>
              {activeMode === 'driver' ? 'Driver Activity' : 'Activity'}
            </Text>
            <Text style={styles.subtitle}>Your rides & courier deliveries</Text>
          </View>
          <View style={styles.summaryPill}>
            <Text style={styles.summaryNum}>{combined.length}</Text>
            <Text style={styles.summaryLabel}>Total</Text>
          </View>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{completedCount}</Text>
            <Text style={styles.statLabel}>Completed</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={[styles.statVal, { color: COLORS.primary }]}>{activeCount}</Text>
            <Text style={styles.statLabel}>Ongoing</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>
              {combined.filter((x) => x._kind === 'courier').length}
            </Text>
            <Text style={styles.statLabel}>Couriers</Text>
          </View>
        </View>

        {/* Filter Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.filterRow}>
            {(['all', 'active', 'rides', 'courier', 'completed', 'cancelled'] as const).map((f) => (
              <TouchableOpacity
                key={f}
                style={[styles.chip, filter === f && styles.chipActive]}
                onPress={() => setFilter(f)}
              >
                <Text style={[styles.chipText, filter === f && { color: '#FFFFFF' }]}>
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>

        {/* Trip / Delivery Cards */}
        {filtered.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="time-outline" size={28} color={COLORS.primary} />
            </View>
            <Text style={styles.emptyTitle}>No trips in this view</Text>
            <Text style={styles.muted}>Completed rides and deliveries will appear here.</Text>
          </View>
        ) : (
          filtered.map((item) => {
            const isCourier = item._kind === 'courier';
            const statusLabel = isCourier
              ? COURIER_STATUS_LABELS[item.status as keyof typeof COURIER_STATUS_LABELS] || item.status
              : item.status;
            const amount = isCourier
              ? activeMode === 'driver'
                ? item.courier_payout
                : item.estimated_fare
              : activeMode === 'driver'
              ? item.driver_payout
              : item.total_fare;
            const isDone = item.status === 'completed' || item.status === 'delivered';
            const isCancelled = item.status === 'cancelled';

            return (
              <View key={`${item._kind}_${item.id}`} style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={styles.rowGap}>
                    <View style={styles.iconCircle}>
                      <Ionicons
                        name={isCourier ? 'cube' : 'car-sport'}
                        size={17}
                        color={COLORS.primary}
                      />
                    </View>
                    <View>
                      <Text style={styles.cat}>
                        {isCourier ? `Courier • ${item.delivery_type}` : `${item.category} Ride`}
                      </Text>
                      <Text style={styles.metaLine}>
                        {item.distance_km} km
                        {item.duration_min
                          ? ` • ${item.duration_min} min`
                          : item.eta_min
                          ? ` • ${item.eta_min} min`
                          : ''}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={[
                      styles.badge,
                      isDone
                        ? styles.badgeGreen
                        : isCancelled
                        ? styles.badgeRed
                        : styles.badgePurple,
                    ]}
                  >
                    {String(statusLabel).replace('_', ' ').toUpperCase()}
                  </Text>
                </View>

                {/* Vertical Route Timeline */}
                <View style={styles.timeline}>
                  <View style={styles.timelineRow}>
                    <View style={styles.dotPurple} />
                    <Text style={styles.addr} numberOfLines={1}>
                      {item.pickup_address}
                    </Text>
                  </View>
                  <View style={styles.timelineStem} />
                  <View style={styles.timelineRow}>
                    <Ionicons name="location" size={14} color={COLORS.ink} />
                    <Text style={styles.addr} numberOfLines={1}>
                      {isCourier ? item.recipient_address : item.dropoff_address}
                    </Text>
                  </View>
                </View>

                {isCourier && (
                  <Text style={styles.muted}>
                    {item.package_type} • Recipient: {item.recipient_name}
                  </Text>
                )}

                <View style={styles.footerRow}>
                  <Text style={styles.payTag}>
                    {item.payment_method ? String(item.payment_method).toUpperCase() : 'CASH'}
                  </Text>
                  <Text style={styles.fare}>{formatCurrency(amount, currency.symbol)}</Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.lightBg },
  scroll: { padding: 16, gap: 14, width: '100%', maxWidth: 680, alignSelf: 'center' },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 24, fontFamily: FONTS.extraBold, color: COLORS.text },
  subtitle: { fontSize: 13, fontFamily: FONTS.medium, color: COLORS.textMuted, marginTop: 2 },
  summaryPill: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  summaryNum: { color: '#FFFFFF', fontSize: 16, fontFamily: FONTS.extraBold },
  summaryLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 10, fontFamily: FONTS.semiBold },
  statsRow: { flexDirection: 'row', gap: 10 },
  statBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  statVal: { fontSize: 18, fontFamily: FONTS.extraBold, color: COLORS.text },
  statLabel: { fontSize: 11, fontFamily: FONTS.semiBold, color: COLORS.textMuted, marginTop: 2 },
  filterRow: { flexDirection: 'row', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontSize: 12, fontFamily: FONTS.bold, color: COLORS.text },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    padding: 28,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: 16, fontFamily: FONTS.bold, color: COLORS.text },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cat: { fontSize: 15, fontFamily: FONTS.bold, color: COLORS.text },
  metaLine: { fontSize: 12, fontFamily: FONTS.medium, color: COLORS.textMuted },
  badge: {
    fontSize: 10,
    fontFamily: FONTS.extraBold,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
  },
  badgeGreen: { backgroundColor: '#DCFCE7', color: '#166534' },
  badgeRed: { backgroundColor: '#FEE2E2', color: '#991B1B' },
  badgePurple: { backgroundColor: COLORS.lightBg, color: COLORS.primary },
  timeline: {
    backgroundColor: COLORS.lightBg,
    borderRadius: RADIUS.md,
    padding: 12,
    gap: 4,
  },
  timelineRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dotPurple: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.primary,
    marginHorizontal: 2,
  },
  timelineStem: {
    width: 1.5,
    height: 12,
    backgroundColor: '#D6CBEF',
    marginLeft: 6,
  },
  addr: { flex: 1, fontSize: 13, fontFamily: FONTS.semiBold, color: COLORS.text },
  muted: { fontSize: 12, fontFamily: FONTS.regular, color: COLORS.textMuted },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  payTag: {
    fontSize: 11,
    fontFamily: FONTS.bold,
    color: COLORS.textMuted,
    backgroundColor: COLORS.lightBg,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  fare: { fontSize: 18, fontFamily: FONTS.extraBold, color: COLORS.primary },
});
