import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';
import { RideChatModal } from '../components/RideChatModal';
import { api } from '../services/api';

export function ChatScreen() {
  const {
    token,
    isGuest,
    activeMode,
    activeRide,
    activeCourier,
    setActiveRide,
    setActiveCourier,
    courierHistory,
  } = useApp();

  const [selectedThread, setSelectedThread] = useState<'active_ride' | 'active_courier' | 'history_courier' | null>(null);

  const threads: Array<{
    key: 'active_ride' | 'active_courier' | 'history_courier';
    type: 'Ride' | 'Courier';
    title: string;
    subtitle: string;
    lastMsg: string;
    time: string;
    messages: any[];
    active: boolean;
  }> = [];

  if (activeRide) {
    const last = activeRide.messages?.[activeRide.messages.length - 1];
    threads.push({
      key: 'active_ride',
      type: 'Ride',
      title:
        activeMode === 'driver'
          ? activeRide.passenger?.full_name || 'Passenger'
          : activeRide.driver?.full_name || 'Assigned Driver',
      subtitle: `${activeRide.category} • ${activeRide.pickup_address}`,
      lastMsg: last?.message || 'Tap to message about your ride',
      time: last?.created_at
        ? new Date(last.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Now',
      messages: activeRide.messages || [],
      active: true,
    });
  }

  if (activeCourier) {
    const last = activeCourier.messages?.[activeCourier.messages.length - 1];
    threads.push({
      key: 'active_courier',
      type: 'Courier',
      title:
        activeMode === 'driver'
          ? activeCourier.recipient_name
          : activeCourier.courier?.full_name || 'Assigned Courier',
      subtitle: `${activeCourier.package_type} • ${activeCourier.recipient_address}`,
      lastMsg: last?.message || 'Tap to message about your delivery',
      time: last?.created_at
        ? new Date(last.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Now',
      messages: activeCourier.messages || [],
      active: true,
    });
  }

  if (courierHistory.length > 0 && !activeCourier) {
    const h = courierHistory[0];
    const last = h.messages?.[h.messages.length - 1];
    threads.push({
      key: 'history_courier',
      type: 'Courier',
      title: h.courier?.full_name || h.recipient_name,
      subtitle: `Completed • ${h.package_type}`,
      lastMsg: last?.message || 'Delivery completed',
      time: new Date(h.created_at).toLocaleDateString(),
      messages: h.messages || [],
      active: false,
    });
  }

  const currentThread = threads.find((t) => t.key === selectedThread) || null;

  const handleSend = async (text: string) => {
    if (!currentThread) return;
    if (currentThread.key === 'active_ride' && activeRide) {
      if (isGuest) {
        const msg = {
          id: `chat_${Date.now()}`,
          sender_role: activeMode,
          message: text,
          created_at: new Date().toISOString(),
        };
        setActiveRide({ ...activeRide, messages: [...(activeRide.messages || []), msg] });
        return;
      }
      if (!token) return;
      const res = await api(`/api/rides/${activeRide.id}/messages`, {
        method: 'POST',
        token,
        body: { message: text },
      });
      setActiveRide({ ...activeRide, messages: [...(activeRide.messages || []), res.message] });
    } else if (currentThread.key === 'active_courier' && activeCourier) {
      const msg = {
        id: `cchat_${Date.now()}`,
        sender_role: activeMode,
        message: text,
        created_at: new Date().toISOString(),
        status: 'sent' as const,
      };
      setActiveCourier((curr) => (curr ? { ...curr, messages: [...curr.messages, msg] } : curr));
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.title}>Messages</Text>
        <Text style={styles.subtitle}>
          Ride & Courier conversations ({activeMode === 'driver' ? 'Driver' : 'Passenger'} Mode)
        </Text>

        {threads.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="chatbubbles-outline" size={40} color={COLORS.primary} />
            <Text style={styles.emptyTitle}>No active conversations</Text>
            <Text style={styles.muted}>
              Start a Ride or Courier delivery to chat in real time with your driver, courier, or passenger.
            </Text>
          </View>
        ) : (
          threads.map((t) => (
            <TouchableOpacity
              key={t.key}
              style={styles.threadCard}
              onPress={() => setSelectedThread(t.key)}
            >
              <View style={styles.avatar}>
                <Ionicons
                  name={t.type === 'Courier' ? 'cube' : 'car-sport'}
                  size={20}
                  color={COLORS.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.threadTitle}>{t.title}</Text>
                  <Text style={styles.time}>{t.time}</Text>
                </View>
                <Text style={styles.typeTag}>
                  {t.type} {t.active ? '• Active' : '• Past'}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {t.lastMsg}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
            </TouchableOpacity>
          ))
        )}
      </ScrollView>

      <RideChatModal
        visible={Boolean(currentThread)}
        onClose={() => setSelectedThread(null)}
        title={currentThread?.title || 'Chat'}
        subtitle={currentThread?.subtitle}
        currentRole={activeMode}
        messages={currentThread?.messages || []}
        onSend={handleSend}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.lightBg },
  scroll: { padding: 16, gap: 12, width: '100%', maxWidth: 680, alignSelf: 'center' },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  subtitle: { fontSize: 13, color: COLORS.textMuted, marginBottom: 4 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    padding: 28,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  emptyTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  threadCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  threadTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  time: { fontSize: 11, color: COLORS.textMuted },
  typeTag: { fontSize: 11, fontWeight: '700', color: COLORS.primary, marginVertical: 2 },
  muted: { fontSize: 12, color: COLORS.textMuted, textAlign: 'left' },
});

