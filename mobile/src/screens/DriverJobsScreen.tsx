import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';
import { formatCurrency } from '../config/country';
import { api } from '../services/api';

export function DriverJobsScreen() {
  const navigation = useNavigation<any>();
  const {
    token,
    isGuest,
    driverProfile,
    activeRide,
    activeCourier,
    setActiveRide,
    setActiveCourier,
    incomingRequests,
    incomingCourierRequests,
    removeIncomingRequest,
    removeIncomingCourierRequest,
    courierHistory,
  } = useApp();

  const [filter, setFilter] = useState<'all' | 'ride' | 'courier' | 'history'>('all');

  const isOnline = Boolean(driverProfile?.is_online);
  const isApproved = driverProfile?.verification_status === 'approved';

  const handleAcceptRide = async (ride: any) => {
    if (activeRide || activeCourier) {
      Alert.alert('Active Job', 'Finish your current ride or courier delivery first.');
      return;
    }
    if (isGuest) {
      removeIncomingRequest(ride.id);
      setActiveRide({ ...ride, driver_id: 'guest_driver', status: 'accepted' });
      navigation.navigate('Dashboard');
      return;
    }
    if (!token) return;
    try {
      const res = await api(`/api/rides/${ride.id}/accept`, { method: 'POST', token });
      removeIncomingRequest(ride.id);
      setActiveRide(res.ride);
      navigation.navigate('Dashboard');
    } catch (err: any) {
      Alert.alert('Unavailable', err.message);
      removeIncomingRequest(ride.id);
    }
  };

  const handleAcceptCourier = (job: any) => {
    if (activeRide || activeCourier) {
      Alert.alert('Active Job', 'Finish your current ride or courier delivery first.');
      return;
    }
    removeIncomingCourierRequest(job.id);
    setActiveCourier({
      ...job,
      status: 'courier_assigned',
      courier: {
        full_name: 'Guest Driver',
        vehicle_type: `${driverProfile?.vehicle_make || 'Toyota'} ${driverProfile?.vehicle_model || 'Corolla'}`,
        plate_number: driverProfile?.plate_number || 'BJL 4021 G',
        rating_avg: driverProfile?.rating_avg || 4.92,
      },
    });
    navigation.navigate('Dashboard');
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.title}>Available Jobs</Text>

        {/* Filter Chips */}
        <View style={styles.filterRow}>
          {(['all', 'ride', 'courier', 'history'] as const).map((f) => (
            <TouchableOpacity
              key={f}
              style={[styles.filterChip, filter === f && styles.filterChipActive]}
              onPress={() => setFilter(f)}
            >
              <Text style={[styles.filterText, filter === f && { color: '#FFFFFF' }]}>
                {f === 'all'
                  ? 'All Open'
                  : f === 'ride'
                  ? 'Rides'
                  : f === 'courier'
                  ? 'Courier'
                  : 'Courier History'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {!isApproved ? (
          <View style={styles.card}>
            <Text style={styles.muted}>
              Complete driver verification on the Dashboard tab to view and accept jobs.
            </Text>
          </View>
        ) : filter === 'history' ? (
          courierHistory.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.muted}>No completed courier deliveries yet.</Text>
            </View>
          ) : (
            courierHistory.map((h) => (
              <View key={h.id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={styles.typePillCourier}>
                    <Ionicons name="cube" size={13} color={COLORS.secondary} />
                    <Text style={styles.typePillTextCourier}>COURIER DELIVERED</Text>
                  </View>
                  <Text style={styles.payoutText}>+{formatCurrency(h.courier_payout)}</Text>
                </View>
                <Text style={styles.boldText}>{h.package_type} • {h.package_description}</Text>
                <Text style={styles.muted}>Pickup: {h.pickup_address}</Text>
                <Text style={styles.muted}>Recipient: {h.recipient_name} • {h.recipient_address}</Text>
              </View>
            ))
          )
        ) : !isOnline ? (
          <View style={styles.card}>
            <Text style={styles.boldText}>You are currently Offline</Text>
            <Text style={styles.muted}>
              Go Online on the Dashboard tab to accept Ride and Courier requests.
            </Text>
          </View>
        ) : (
          <>
            {(filter === 'all' || filter === 'ride') &&
              incomingRequests.map((r) => (
                <View key={r.id} style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View style={styles.typePillRide}>
                      <Ionicons name="car-sport" size={13} color="#FFFFFF" />
                      <Text style={styles.typePillTextRide}>RIDE • {r.category}</Text>
                    </View>
                    <Text style={styles.payoutText}>+{formatCurrency(r.driver_payout)}</Text>
                  </View>
                  <Text style={styles.muted}>{r.distance_km} km • ~{r.duration_min} min</Text>
                  <Text style={styles.addr}>Pickup: {r.pickup_address}</Text>
                  <Text style={styles.addr}>Dropoff: {r.dropoff_address}</Text>
                  <View style={styles.btnRow}>
                    <TouchableOpacity style={[styles.acceptBtn, { flex: 1 }]} onPress={() => handleAcceptRide(r)}>
                      <Text style={styles.acceptText}>Accept Ride</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.declineBtn}
                      onPress={() => removeIncomingRequest(r.id)}
                    >
                      <Text style={styles.declineText}>Decline</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}

            {(filter === 'all' || filter === 'courier') &&
              incomingCourierRequests.map((j) => (
                <View key={j.id} style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View style={styles.typePillCourier}>
                      <Ionicons name="cube" size={13} color={COLORS.secondary} />
                      <Text style={styles.typePillTextCourier}>
                        COURIER • {j.delivery_type.toUpperCase()}
                      </Text>
                    </View>
                    <Text style={styles.payoutText}>+{formatCurrency(j.courier_payout)}</Text>
                  </View>
                  <Text style={styles.boldText}>
                    {j.package_type} ({j.package_size}, {j.package_weight_kg} kg)
                  </Text>
                  <Text style={styles.muted}>{j.package_description}</Text>
                  <Text style={styles.addr}>Pickup: {j.pickup_address}</Text>
                  <Text style={styles.addr}>
                    Recipient: {j.recipient_name} • {j.recipient_address}
                  </Text>
                  <Text style={styles.muted}>{j.distance_km} km • Est. {j.eta_min} min</Text>
                  <View style={styles.btnRow}>
                    <TouchableOpacity
                      style={[styles.acceptBtn, { flex: 1 }]}
                      onPress={() => handleAcceptCourier(j)}
                    >
                      <Text style={styles.acceptText}>Accept Courier</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.declineBtn}
                      onPress={() => removeIncomingCourierRequest(j.id)}
                    >
                      <Text style={styles.declineText}>Reject</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}

            {((filter === 'ride' && incomingRequests.length === 0) ||
              (filter === 'courier' && incomingCourierRequests.length === 0) ||
              (filter === 'all' &&
                incomingRequests.length === 0 &&
                incomingCourierRequests.length === 0)) && (
              <View style={styles.card}>
                <Text style={styles.muted}>No open requests in this category right now.</Text>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.lightBg },
  scroll: { padding: 16, gap: 12, width: '100%', maxWidth: 680, alignSelf: 'center' },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  filterRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  filterChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  filterText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 6,
    ...SHADOW,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  typePillRide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  typePillTextRide: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  typePillCourier: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#EDE7FA',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  typePillTextCourier: { color: COLORS.secondary, fontSize: 11, fontWeight: '800' },
  payoutText: { fontSize: 16, fontWeight: '800', color: COLORS.success },
  boldText: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  addr: { fontSize: 13, color: COLORS.text },
  muted: { fontSize: 12, color: COLORS.textMuted },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  acceptBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  acceptText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  declineBtn: {
    backgroundColor: COLORS.lightBg,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: 'center',
  },
  declineText: { color: COLORS.text, fontWeight: '700', fontSize: 13 },
});

