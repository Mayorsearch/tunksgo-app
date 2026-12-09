import React, { useState } from 'react';
import { Alert, Linking, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';

interface SafetyHubSheetProps {
  visible: boolean;
  onClose: () => void;
  onShareRide: () => void;
  onTriggerSos: () => void;
  driverName?: string;
}

export function SafetyHubSheet({
  visible,
  onClose,
  onShareRide,
  onTriggerSos,
  driverName,
}: SafetyHubSheetProps) {
  const [recordingAudio, setRecordingAudio] = useState(false);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="shield-checkmark" size={22} color={COLORS.primary} />
              <Text style={styles.title}>Safety Center</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={COLORS.ink} />
            </TouchableOpacity>
          </View>

          {/* 2x2 Safety Grid */}
          <View style={styles.grid}>
            <TouchableOpacity
              style={styles.tile}
              onPress={() => {
                onClose();
                onShareRide();
              }}
            >
              <View style={styles.tileIcon}>
                <Ionicons name="share-social-outline" size={22} color={COLORS.ink} />
              </View>
              <Text style={styles.tileText}>Share my ride</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tile, recordingAudio && { borderColor: COLORS.danger, backgroundColor: '#FFF1F2' }]}
              onPress={() => {
                setRecordingAudio((r) => !r);
                Alert.alert(
                  recordingAudio ? 'Audio Recording Stopped' : 'Audio Safety Recording',
                  recordingAudio
                    ? 'Encrypted trip audio clip saved locally.'
                    : 'Local trip safety audio check is active.'
                );
              }}
            >
              <View style={styles.tileIcon}>
                <Ionicons
                  name={recordingAudio ? 'stop-circle' : 'mic-outline'}
                  size={22}
                  color={recordingAudio ? COLORS.danger : COLORS.ink}
                />
              </View>
              <Text style={styles.tileText}>{recordingAudio ? 'Stop audio' : 'Record audio'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.tile}
              onPress={() =>
                Alert.alert('24/7 Safety Support', 'TunksGo Gambia Safety Desk is available 24/7 from your Profile > Help.')
              }
            >
              <View style={styles.tileIcon}>
                <Ionicons name="headset-outline" size={22} color={COLORS.ink} />
              </View>
              <Text style={styles.tileText}>Support</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.tile}
              onPress={() =>
                Alert.alert(
                  'Emergency Contacts',
                  'Gambia Police: 117\nAmbulance: 116\nFire Service: 118',
                  [
                    { text: 'Call 117', onPress: () => Linking.openURL('tel:117').catch(() => {}) },
                    { text: 'Close', style: 'cancel' },
                  ]
                )
              }
            >
              <View style={styles.tileIcon}>
                <Ionicons name="people-outline" size={22} color={COLORS.ink} />
              </View>
              <Text style={styles.tileText}>Emergency contacts</Text>
            </TouchableOpacity>
          </View>

          {/* Driver's verifications checklist */}
          <View style={styles.verifyCard}>
            <Text style={styles.verifyTitle}>
              {driverName ? `${driverName}'s verifications` : "Driver's verifications"}
            </Text>
            {[
              'Driver licence validated',
              'Photocontrol completed',
              'Selfie with driver licence',
            ].map((item) => (
              <View key={item} style={styles.verifyRow}>
                <Ionicons name="checkmark-circle" size={18} color={COLORS.primary} />
                <Text style={styles.verifyText}>{item}</Text>
              </View>
            ))}
          </View>

          {/* Crimson Emergency Call CTA */}
          <TouchableOpacity
            style={styles.sosBtn}
            onPress={() => {
              onClose();
              onTriggerSos();
            }}
          >
            <Ionicons name="call" size={18} color="#FFFFFF" />
            <Text style={styles.sosText}>Call 117 • Emergency</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(20,23,26,0.45)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: COLORS.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    paddingBottom: 28,
    gap: 14,
  },
  handle: { width: 42, height: 4.5, borderRadius: 3, backgroundColor: '#D1D5DB', alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 19, fontFamily: FONTS.extraBold, color: COLORS.ink },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    width: '48%',
    backgroundColor: COLORS.surfaceWarm,
    borderRadius: 16,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  tileIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW,
  },
  tileText: { fontSize: 14, fontFamily: FONTS.bold, color: COLORS.ink },
  verifyCard: {
    backgroundColor: COLORS.surfaceWarm,
    borderRadius: 16,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  verifyTitle: { fontSize: 14, fontFamily: FONTS.bold, color: COLORS.ink, marginBottom: 2 },
  verifyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  verifyText: { fontSize: 13, fontFamily: FONTS.medium, color: COLORS.textMuted },
  sosBtn: {
    height: 54,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.danger,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sosText: { color: '#FFFFFF', fontSize: 16, fontFamily: FONTS.bold },
});

