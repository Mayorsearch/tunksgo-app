import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Image,
  Modal,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Linking } from 'react-native';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';
import { api } from '../services/api';
import { DEFAULT_COUNTRY } from '../config/country';
import { GUEST_DEMO_PLACES } from '../guest/guestData';
import { confirmAction } from '../utils/confirm';
import { WalletScreen } from './WalletScreen';

function getInitials(name?: string) {
  if (!name) return 'TG';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || 'TG';
}

export function ProfileScreen() {
  const { token, isGuest, user, driverProfile, activeMode, currency, logout, exitGuestMode, refreshSession } = useApp();

  const [fullName, setFullName] = useState(user?.full_name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [tickets, setTickets] = useState<any[]>([]);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [termsOpen, setTermsOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<'none' | 'settings' | 'addresses' | 'notifications' | 'support'>('none');
  const [notifPrefs, setNotifPrefs] = useState({
    ride_updates: true,
    courier_updates: true,
    chat_messages: true,
    promotions: false,
  });
  const [notifHistory, setNotifHistory] = useState<any[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);

  const showFeedback = (type: 'success' | 'info' | 'error', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 3500);
  };

  useEffect(() => {
    setFullName(user?.full_name || '');
    setPhone(user?.phone || '');
  }, [user?.full_name, user?.phone]);

  useEffect(() => {
    if (isGuest) {
      setNotifHistory([
        {
          id: 'gntf_1',
          title: 'Welcome to TunksGo',
          body: 'Demo push notifications are stored locally in Guest Mode.',
          created_at: new Date().toISOString(),
        },
      ]);
      return;
    }
    if (!token) return;
    api('/api/support/tickets', { token })
      .then((r) => setTickets(r.tickets || []))
      .catch(() => {});
    api('/api/notifications/preferences', { token })
      .then((r) => {
        if (r.preferences) {
          setNotifPrefs({
            ride_updates: Boolean(r.preferences.ride_updates),
            courier_updates: Boolean(r.preferences.courier_updates),
            chat_messages: Boolean(r.preferences.chat_messages),
            promotions: Boolean(r.preferences.promotions),
          });
        }
      })
      .catch(() => {});
    api('/api/notifications?limit=20', { token })
      .then((r) => setNotifHistory(r.notifications || []))
      .catch(() => {});
  }, [token, isGuest]);

  const toggleNotifPref = async (key: keyof typeof notifPrefs) => {
    const next = { ...notifPrefs, [key]: !notifPrefs[key] };
    setNotifPrefs(next);
    if (isGuest || !token) return;
    try {
      await api('/api/notifications/preferences', {
        method: 'PUT',
        token,
        body: next,
      });
    } catch (err: any) {
      showFeedback('error', err.message || 'Failed to update preferences');
    }
  };

  const handleSaveProfile = async () => {
    if (isGuest) {
      showFeedback('info', 'Profile edits are disabled in Guest Mode.');
      Alert.alert('Guest Mode', 'Profile edits are disabled in Guest Mode.');
      return;
    }
    if (!token) return;
    try {
      await api('/api/auth/profile', {
        method: 'PATCH',
        token,
        body: { full_name: fullName, phone },
      });
      await refreshSession();
      showFeedback('success', 'Profile updated.');
    } catch (err: any) {
      showFeedback('error', err.message);
    }
  };

  const handleSubmitTicket = async () => {
    if (!subject.trim() || !description.trim()) {
      showFeedback('error', 'Please enter both a subject and description.');
      return;
    }
    if (isGuest) {
      setTickets((prev) => [
        { id: `gtkt_${Date.now()}`, subject, status: 'demo-local' },
        ...prev,
      ]);
      setSubject('');
      setDescription('');
      showFeedback('info', 'Demo ticket recorded locally (no database write).');
      return;
    }
    if (!token) return;
    try {
      await api('/api/support/tickets', {
        method: 'POST',
        token,
        body: {
          user_mode: activeMode,
          category: 'general',
          subject,
          description,
        },
      });
      setSubject('');
      setDescription('');
      const r = await api('/api/support/tickets', { token });
      setTickets(r.tickets || []);
      showFeedback('success', 'Support ticket submitted.');
    } catch (err: any) {
      showFeedback('error', err.message);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {feedback && (
          <View
            style={[
              styles.feedbackBar,
              feedback.type === 'error'
                ? { backgroundColor: '#FEE2E2' }
                : feedback.type === 'success'
                ? { backgroundColor: '#DCFCE7' }
                : { backgroundColor: '#EDE7FA' },
            ]}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: '700',
                color:
                  feedback.type === 'error'
                    ? '#991B1B'
                    : feedback.type === 'success'
                    ? '#166534'
                    : COLORS.secondary,
              }}
            >
              {feedback.text}
            </Text>
          </View>
        )}

        {/* Uber / Bolt / inDrive style Account Header */}
        <View style={styles.accountHeader}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={[styles.name, { fontSize: 24, fontFamily: FONTS.extraBold }]}>
                {user?.full_name || 'Rider'}
              </Text>
              {isGuest && (
                <View style={styles.guestBadge}>
                  <Text style={styles.guestBadgeText}>GUEST</Text>
                </View>
              )}
            </View>
            <View style={styles.ratingPill}>
              <Ionicons name="star" size={13} color={COLORS.primary} />
              <Text style={styles.ratingPillText}>
                {activeMode === 'driver' ? driverProfile?.rating_avg || '5.0' : user?.rating_avg || '5.0'} •{' '}
                {DEFAULT_COUNTRY.flag} {DEFAULT_COUNTRY.name}
              </Text>
            </View>
            <Text style={[styles.muted, { marginTop: 4 }]} numberOfLines={1}>{user?.email}</Text>
          </View>
          {user?.avatar_url ? (
            <Image source={{ uri: user.avatar_url }} style={styles.avatarImg} />
          ) : (
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{getInitials(user?.full_name)}</Text>
            </View>
          )}
        </View>

        {/* 3-Tile Quick Shortcuts (Help | Wallet | Safety) */}
        <View style={styles.shortcutRow}>
          <TouchableOpacity
            style={styles.shortcutTile}
            onPress={() => setActiveSection((s) => (s === 'support' ? 'none' : 'support'))}
          >
            <Ionicons name="help-buoy-outline" size={22} color={COLORS.primary} />
            <Text style={styles.shortcutLabel}>Help</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.shortcutTile} onPress={() => setWalletOpen(true)}>
            <Ionicons name="wallet-outline" size={22} color={COLORS.primary} />
            <Text style={styles.shortcutLabel}>Wallet</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.shortcutTile}
            onPress={() =>
              Alert.alert(
                'TunksGo Safety (The Gambia)',
                'Emergency Police: 117\nAmbulance: 116\nEvery trip is GPS-tracked.',
                [
                  { text: 'Call 117', onPress: () => Linking.openURL('tel:117').catch(() => {}) },
                  { text: 'Close', style: 'cancel' },
                ]
              )
            }
          >
            <Ionicons name="shield-checkmark-outline" size={22} color={COLORS.primary} />
            <Text style={styles.shortcutLabel}>Safety</Text>
          </TouchableOpacity>
        </View>

        {/* Driver Vehicle Status (shown only in Driver mode) */}
        {activeMode === 'driver' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Driver & Vehicle Profile</Text>
            <View style={styles.infoRow}>
              <Text style={styles.muted}>Verification</Text>
              <Text style={styles.infoVal}>
                {(driverProfile?.verification_status || 'not_submitted').toUpperCase()}
              </Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.muted}>Vehicle</Text>
              <Text style={styles.infoVal}>
                {driverProfile?.vehicle_make
                  ? `${driverProfile.vehicle_year || ''} ${driverProfile.vehicle_make} ${driverProfile.vehicle_model}`
                  : 'Not configured'}
              </Text>
            </View>
            <View style={[styles.infoRow, { borderBottomWidth: 0 }]}>
              <Text style={styles.muted}>Plate & Category</Text>
              <Text style={styles.infoVal}>
                {driverProfile?.plate_number || '—'} • {driverProfile?.vehicle_category || 'Economy'}
              </Text>
            </View>
          </View>
        )}

        {/* Clean Menu List (matches UI/UX reference) */}
        <View style={styles.menuCard}>
          <TouchableOpacity style={styles.menuRow} onPress={() => setWalletOpen(true)}>
            <View style={styles.menuIconWrap}>
              <Ionicons name="wallet-outline" size={19} color={COLORS.primary} />
            </View>
            <Text style={styles.menuText}>
              {activeMode === 'driver' ? 'My Earnings & Wallet' : 'TunksGo Wallet'}
            </Text>
            <Text style={styles.menuMeta}>
              {currency.symbol}
              {Number(
                activeMode === 'driver'
                  ? driverProfile?.driver_wallet_balance || 0
                  : user?.passenger_wallet_balance || 0
              ).toLocaleString()}
            </Text>
            <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
          </TouchableOpacity>

          {activeMode === 'passenger' && (
            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => setActiveSection((s) => (s === 'addresses' ? 'none' : 'addresses'))}
            >
              <View style={styles.menuIconWrap}>
                <Ionicons name="bookmark-outline" size={19} color={COLORS.primary} />
              </View>
              <Text style={styles.menuText}>Saved Addresses ({DEFAULT_COUNTRY.name})</Text>
              <Ionicons name={activeSection === 'addresses' ? 'chevron-down' : 'chevron-forward'} size={18} color={COLORS.textMuted} />
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveSection((s) => (s === 'notifications' ? 'none' : 'notifications'))}
          >
            <View style={styles.menuIconWrap}>
              <Ionicons name="notifications-outline" size={19} color={COLORS.primary} />
            </View>
            <Text style={styles.menuText}>Notifications</Text>
            <Ionicons name={activeSection === 'notifications' ? 'chevron-down' : 'chevron-forward'} size={18} color={COLORS.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveSection((s) => (s === 'support' ? 'none' : 'support'))}
          >
            <View style={styles.menuIconWrap}>
              <Ionicons name="help-circle-outline" size={19} color={COLORS.primary} />
            </View>
            <Text style={styles.menuText}>Help & Support</Text>
            <Ionicons name={activeSection === 'support' ? 'chevron-down' : 'chevron-forward'} size={18} color={COLORS.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveSection((s) => (s === 'settings' ? 'none' : 'settings'))}
          >
            <View style={styles.menuIconWrap}>
              <Ionicons name="settings-outline" size={19} color={COLORS.primary} />
            </View>
            <Text style={styles.menuText}>Account Settings</Text>
            <Ionicons name={activeSection === 'settings' ? 'chevron-down' : 'chevron-forward'} size={18} color={COLORS.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity style={[styles.menuRow, { borderBottomWidth: 0 }]} onPress={() => setTermsOpen(true)}>
            <View style={styles.menuIconWrap}>
              <Ionicons name="document-text-outline" size={19} color={COLORS.primary} />
            </View>
            <Text style={styles.menuText}>Terms & Privacy</Text>
            <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Expandable Settings / Addresses / Notifications / Support */}
        {activeSection === 'settings' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Account Settings</Text>
            <View style={{ gap: 8 }}>
              <TextInput style={styles.input} value={fullName} onChangeText={setFullName} placeholder="Full Name" />
              <TextInput style={styles.input} value={phone} onChangeText={setPhone} placeholder="Phone" />
              <TouchableOpacity style={styles.primaryBtn} onPress={handleSaveProfile}>
                <Text style={styles.primaryBtnText}>Save Changes</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {activeSection === 'addresses' && activeMode === 'passenger' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Saved Addresses ({DEFAULT_COUNTRY.name})</Text>
            {GUEST_DEMO_PLACES.slice(0, 3).map((loc) => (
              <View key={loc.id} style={styles.infoRow}>
                <Text style={{ fontWeight: '700', fontFamily: FONTS.bold, color: COLORS.text }}>{loc.label}</Text>
                <Text style={[styles.muted, { flex: 1, textAlign: 'right' }]} numberOfLines={1}>
                  {loc.address}
                </Text>
              </View>
            ))}
          </View>
        )}

        {activeSection === 'notifications' && (
          <View style={styles.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>Notifications</Text>
              <TouchableOpacity onPress={() => setNotifOpen(true)}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: COLORS.primary }}>
                  History ({notifHistory.length})
                </Text>
              </TouchableOpacity>
            </View>
            {(
              [
                ['ride_updates', 'Ride Updates'],
                ['courier_updates', 'Courier Delivery Updates'],
                ['chat_messages', 'Chat Messages'],
                ['promotions', 'Promotions & Offers'],
              ] as const
            ).map(([key, label]) => (
              <View key={key} style={styles.infoRow}>
                <Text style={{ fontSize: 14, color: COLORS.text, fontWeight: '600' }}>{label}</Text>
                <Switch
                  value={notifPrefs[key]}
                  onValueChange={() => toggleNotifPref(key)}
                  trackColor={{ false: '#D6CBEF', true: COLORS.primary }}
                />
              </View>
            ))}
          </View>
        )}

        {activeSection === 'support' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {activeMode === 'driver' ? 'Driver Support' : 'Customer Support'}
            </Text>
            <View style={{ gap: 8 }}>
              <TextInput style={styles.input} value={subject} onChangeText={setSubject} placeholder="Issue subject" />
              <TextInput
                style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]}
                multiline
                value={description}
                onChangeText={setDescription}
                placeholder="Describe how we can help..."
              />
              <TouchableOpacity style={styles.secondaryBtn} onPress={handleSubmitTicket}>
                <Text style={styles.secondaryBtnText}>Submit Support Ticket</Text>
              </TouchableOpacity>
            </View>

            {tickets.length > 0 && (
              <View style={{ marginTop: 12, gap: 8 }}>
                {tickets.slice(0, 5).map((t) => (
                  <View key={t.id} style={styles.ticketRow}>
                    <Text style={{ fontWeight: '700', color: COLORS.text }}>
                      {t.subject} ({t.status})
                    </Text>
                    {t.admin_response ? (
                      <Text style={{ fontSize: 12, color: COLORS.primary, marginTop: 2 }}>
                        Support: {t.admin_response}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={() =>
            confirmAction(
              isGuest ? 'Exit Guest Mode' : 'Log Out',
              isGuest
                ? 'Exit Guest Mode and return to the welcome screen?'
                : 'Are you sure you want to log out of TunksGo?',
              isGuest ? exitGuestMode : logout,
              isGuest ? 'Exit Guest' : 'Log Out'
            )
          }
        >
          <Ionicons name="log-out-outline" size={18} color={COLORS.danger} />
          <Text style={styles.logoutText}>{isGuest ? 'Exit Guest Mode' : 'Log Out'}</Text>
        </TouchableOpacity>
      </ScrollView>

      <Modal visible={termsOpen} animationType="slide" onRequestClose={() => setTermsOpen(false)}>
        <SafeAreaView style={styles.safe}>
          <View style={styles.modalHeader}>
            <Text style={styles.sectionTitle}>Terms & Privacy • TunksGo</Text>
            <TouchableOpacity onPress={() => setTermsOpen(false)}>
              <Ionicons name="close" size={24} color={COLORS.text} />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.scroll}>
            <View style={styles.card}>
              <Text style={{ fontWeight: '800', marginBottom: 6 }}>1. Operating Market</Text>
              <Text style={styles.muted}>
                TunksGo operates in The Gambia (GMD). Prohibited, hazardous, or illegal items are strictly forbidden in Courier deliveries.
              </Text>
              <Text style={{ fontWeight: '800', marginTop: 14, marginBottom: 6 }}>2. Guest & Demo Mode</Text>
              <Text style={styles.muted}>
                Guest Mode uses local device storage only and does not process real payments, live GPS broadcasts, or production bookings.
              </Text>
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>
      <Modal visible={walletOpen} animationType="slide" onRequestClose={() => setWalletOpen(false)}>
        <SafeAreaView style={styles.safe}>
          <View style={styles.modalHeader}>
            <Text style={styles.sectionTitle}>Passenger Wallet</Text>
            <TouchableOpacity onPress={() => setWalletOpen(false)}>
              <Ionicons name="close" size={24} color={COLORS.text} />
            </TouchableOpacity>
          </View>
          <WalletScreen />
        </SafeAreaView>
      </Modal>
      <Modal visible={notifOpen} animationType="slide" onRequestClose={() => setNotifOpen(false)}>
        <SafeAreaView style={styles.safe}>
          <View style={styles.modalHeader}>
            <Text style={styles.sectionTitle}>Notification History</Text>
            <TouchableOpacity onPress={() => setNotifOpen(false)}>
              <Ionicons name="close" size={24} color={COLORS.text} />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.scroll}>
            {notifHistory.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.muted}>No notifications yet.</Text>
              </View>
            ) : (
              notifHistory.map((n) => (
                <View key={n.id} style={styles.card}>
                  <Text style={{ fontWeight: '800', color: COLORS.text }}>{n.title}</Text>
                  <Text style={[styles.muted, { marginTop: 4 }]}>{n.body}</Text>
                  <Text style={{ fontSize: 11, color: COLORS.textMuted, marginTop: 6 }}>
                    {n.created_at}
                  </Text>
                </View>
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.lightBg },
  scroll: { padding: 16, gap: 14, width: '100%', maxWidth: 680, alignSelf: 'center' },
  feedbackBar: { padding: 12, borderRadius: RADIUS.md },
  avatarImg: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 2,
    borderColor: COLORS.primary,
  },
  avatarText: { fontSize: 20, fontWeight: '800', color: COLORS.primary },
  guestBadge: {
    backgroundColor: '#EDE7FA',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  guestBadgeText: { fontSize: 10, fontWeight: '800', color: COLORS.secondary },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  infoVal: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  card: {
    backgroundColor: '#fff',
    borderRadius: RADIUS.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  avatar: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 19, fontWeight: '800', color: COLORS.text },
  muted: { fontSize: 13, color: COLORS.textMuted },
  sectionLabel: { fontSize: 12, fontWeight: '700', color: COLORS.textMuted, marginBottom: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text, marginBottom: 10 },
  input: {
    backgroundColor: COLORS.lightBg,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: COLORS.text,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  secondaryBtn: {
    backgroundColor: COLORS.lightBg,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryBtnText: { color: COLORS.primary, fontWeight: '700', fontSize: 14 },
  ticketRow: {
    padding: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.lightBg,
  },
  logoutBtn: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FEE2E2',
    paddingVertical: 14,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: { color: COLORS.danger, fontWeight: '800', fontFamily: FONTS.extraBold, fontSize: 15 },
  menuCard: {
    backgroundColor: COLORS.background,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
    ...SHADOW,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  menuIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuText: { flex: 1, fontSize: 15, fontWeight: '600', fontFamily: FONTS.semiBold, color: COLORS.text },
  menuMeta: { fontSize: 13, fontWeight: '700', fontFamily: FONTS.bold, color: COLORS.primary },
  accountHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: COLORS.background,
    borderRadius: RADIUS.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  ratingPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.lightBg,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    marginTop: 6,
  },
  ratingPillText: { fontSize: 12, fontWeight: '700', fontFamily: FONTS.bold, color: COLORS.text },
  shortcutRow: { flexDirection: 'row', gap: 10 },
  shortcutTile: {
    flex: 1,
    backgroundColor: COLORS.background,
    borderRadius: RADIUS.lg,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  shortcutLabel: { fontSize: 13, fontWeight: '700', fontFamily: FONTS.bold, color: COLORS.text },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
});

