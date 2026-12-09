import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { PlaceSuggestion } from '../services/api';
import { haversineDistanceKm } from '../guest/rideSimulation';
import { MapCoord } from './RideMap';

interface RouteSearchModalProps {
  visible: boolean;
  onClose: () => void;
  pickupAddress: string;
  onChangePickupAddress: (val: string) => void;
  dropoffQuery: string;
  onChangeDropoffQuery: (val: string) => void;
  suggestions: PlaceSuggestion[];
  searching: boolean;
  savedLocations: any[];
  currentLocation: MapCoord | null;
  pickupCoord: MapCoord | null;
  onUseCurrentLocation: () => void;
  onPickOnMap: (target: 'pickup' | 'dropoff') => void;
  onSelectDestination: (label: string, lat: number, lng: number) => void;
  onSwapEndpoints: () => void;
  stops: string[];
  onAddStop: () => void;
  onChangeStop: (idx: number, val: string) => void;
  onRemoveStop: (idx: number) => void;
}

export function RouteSearchModal({
  visible,
  onClose,
  pickupAddress,
  onChangePickupAddress,
  dropoffQuery,
  onChangeDropoffQuery,
  suggestions,
  searching,
  savedLocations,
  currentLocation,
  pickupCoord,
  onUseCurrentLocation,
  onPickOnMap,
  onSelectDestination,
  onSwapEndpoints,
  stops,
  onAddStop,
  onChangeStop,
  onRemoveStop,
}: RouteSearchModalProps) {
  const [tab, setTab] = useState<'suggested' | 'saved'>('suggested');
  const origin = pickupCoord || currentLocation || { lat: 13.4549, lng: -16.579 };

  const formatDist = (lat: number, lng: number) => {
    const km = haversineDistanceKm(origin, { lat, lng });
    return `${km.toFixed(1)} km`;
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Ionicons name="close" size={22} color={COLORS.ink} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Enter your route</Text>
          <View style={{ width: 38 }} />
        </View>

        {/* Unified Bordered Dual-Input Route Box */}
        <View style={styles.routeBox}>
          {/* Pickup row */}
          <View style={styles.inputRow}>
            <View style={styles.greenDot} />
            <TextInput
              style={styles.input}
              value={pickupAddress}
              onChangeText={onChangePickupAddress}
              placeholder="Pickup location"
              placeholderTextColor={COLORS.textMuted}
            />
            {pickupAddress.length > 0 && (
              <TouchableOpacity onPress={() => onChangePickupAddress('')} style={styles.iconPad}>
                <Ionicons name="close-circle" size={17} color={COLORS.textMuted} />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.mapPill}
              onPress={() => {
                onClose();
                onPickOnMap('pickup');
              }}
            >
              <Text style={styles.mapPillText}>Map</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.plusBtn} onPress={onAddStop}>
              <Ionicons name="add" size={18} color={COLORS.ink} />
            </TouchableOpacity>
          </View>

          {/* Optional intermediate stops */}
          {stops.map((st, idx) => (
            <React.Fragment key={idx}>
              <View style={styles.divider} />
              <View style={styles.inputRow}>
                <Ionicons name="ellipse-outline" size={12} color={COLORS.textMuted} />
                <TextInput
                  style={styles.input}
                  value={st}
                  onChangeText={(v) => onChangeStop(idx, v)}
                  placeholder={`Stop ${idx + 1} (optional)`}
                  placeholderTextColor={COLORS.textMuted}
                />
                <TouchableOpacity onPress={() => onRemoveStop(idx)} style={styles.iconPad}>
                  <Ionicons name="close" size={17} color={COLORS.textMuted} />
                </TouchableOpacity>
              </View>
            </React.Fragment>
          ))}

          <View style={styles.divider} />

          {/* Destination row */}
          <View style={styles.inputRow}>
            <Ionicons name="flag" size={15} color={COLORS.ink} />
            <TextInput
              style={styles.input}
              value={dropoffQuery}
              onChangeText={onChangeDropoffQuery}
              placeholder="Where to?"
              placeholderTextColor={COLORS.textMuted}
              autoFocus
            />
            {dropoffQuery.length > 0 && (
              <TouchableOpacity onPress={() => onChangeDropoffQuery('')} style={styles.iconPad}>
                <Ionicons name="close-circle" size={17} color={COLORS.textMuted} />
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.swapBtn} onPress={onSwapEndpoints}>
              <Ionicons name="swap-vertical" size={18} color={COLORS.ink} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Choose current location quick row */}
        <TouchableOpacity
          style={styles.currentLocRow}
          onPress={() => {
            onUseCurrentLocation();
          }}
        >
          <View style={styles.circleIcon}>
            <Ionicons name="locate" size={18} color={COLORS.primary} />
          </View>
          <Text style={styles.currentLocText}>Choose current location</Text>
        </TouchableOpacity>

        {/* Suggested / Saved filter pills */}
        <View style={styles.filterRow}>
          <TouchableOpacity
            style={[styles.filterPill, tab === 'suggested' && styles.filterPillActive]}
            onPress={() => setTab('suggested')}
          >
            <Text style={[styles.filterText, tab === 'suggested' && styles.filterTextActive]}>
              Suggested
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.filterPill, tab === 'saved' && styles.filterPillActive]}
            onPress={() => setTab('saved')}
          >
            <Text style={[styles.filterText, tab === 'saved' && styles.filterTextActive]}>
              Saved
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.filterPill}
            onPress={() => {
              onClose();
              onPickOnMap('dropoff');
            }}
          >
            <Ionicons name="pin-outline" size={14} color={COLORS.ink} />
            <Text style={styles.filterText}>Set on map</Text>
          </TouchableOpacity>
        </View>

        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
          {searching && <ActivityIndicator style={{ marginTop: 18 }} color={COLORS.primary} />}

          {tab === 'suggested' &&
            suggestions.map((s) => {
              const parts = s.display_name.split(',');
              const title = parts[0]?.trim() || s.display_name;
              const sub = parts.slice(1).join(',').trim() || 'The Gambia';
              return (
                <TouchableOpacity
                  key={s.place_id}
                  style={styles.resultRow}
                  onPress={() => {
                    onSelectDestination(s.display_name, s.lat, s.lng);
                    onClose();
                  }}
                >
                  <View style={styles.circleIcon}>
                    <Ionicons name="location-outline" size={18} color={COLORS.ink} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.resultTitle} numberOfLines={1}>{title}</Text>
                    <Text style={styles.resultSub} numberOfLines={1}>{sub}</Text>
                  </View>
                  <Text style={styles.resultDist}>{formatDist(s.lat, s.lng)}</Text>
                </TouchableOpacity>
              );
            })}

          {(tab === 'saved' || (tab === 'suggested' && suggestions.length === 0 && !searching)) &&
            savedLocations.map((loc) => (
              <TouchableOpacity
                key={loc.id}
                style={styles.resultRow}
                onPress={() => {
                  onSelectDestination(loc.address, loc.lat, loc.lng);
                  onClose();
                }}
              >
                <View style={styles.circleIcon}>
                  <Ionicons
                    name={loc.label === 'Home' ? 'home-outline' : loc.label === 'Work' ? 'briefcase-outline' : 'star-outline'}
                    size={18}
                    color={COLORS.primary}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.resultTitle} numberOfLines={1}>{loc.label}</Text>
                  <Text style={styles.resultSub} numberOfLines={1}>{loc.address}</Text>
                </View>
                <Text style={styles.resultDist}>{formatDist(loc.lat, loc.lng)}</Text>
              </TouchableOpacity>
            ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 17, fontFamily: FONTS.bold, color: COLORS.ink },
  routeBox: {
    marginHorizontal: 16,
    marginTop: 6,
    backgroundColor: COLORS.background,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 4,
    ...SHADOW,
  },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 },
  greenDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.primary, marginHorizontal: 2 },
  input: { flex: 1, fontSize: 15, fontFamily: FONTS.medium, color: COLORS.ink, paddingVertical: 8 },
  iconPad: { padding: 4 },
  divider: { height: 1, backgroundColor: COLORS.border, marginLeft: 24 },
  mapPill: {
    backgroundColor: COLORS.pillBg,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  mapPillText: { fontSize: 12, fontFamily: FONTS.bold, color: COLORS.ink },
  plusBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentLocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  currentLocText: { fontSize: 14, fontFamily: FONTS.bold, color: COLORS.primary },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.pillBg,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  filterPillActive: { backgroundColor: COLORS.ink },
  filterText: { fontSize: 13, fontFamily: FONTS.semiBold, color: COLORS.ink },
  filterTextActive: { color: '#FFFFFF' },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  circleIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultTitle: { fontSize: 15, fontFamily: FONTS.bold, color: COLORS.ink },
  resultSub: { fontSize: 12, fontFamily: FONTS.regular, color: COLORS.textMuted, marginTop: 2 },
  resultDist: { fontSize: 13, fontFamily: FONTS.semiBold, color: COLORS.textMuted },
});

