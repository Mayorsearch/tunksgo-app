import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';
import { api } from '../services/api';
import { GUEST_DAILY_SERIES } from '../guest/guestData';

export function WalletScreen() {
  const {
    token,
    isGuest,
    user,
    driverProfile,
    activeMode,
    currency,
    courierEarningsTotal,
    courierCompletedCount,
    refreshSession,
  } = useApp();
  const [overview, setOverview] = useState<any>(null);
  const [earnings, setEarnings] = useState<any>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [topupAmount, setTopupAmount] = useState('500');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');

  const load = async () => {
    if (isGuest) {
      setOverview({
        passenger_wallet_balance: user?.passenger_wallet_balance || 1500,
        driver_wallet_balance: driverProfile?.driver_wallet_balance || 3450,
        driver_total_earnings: driverProfile?.total_earnings || 18900,
        transactions: [
          {
            id: 'g_txn_1',
            description:
              activeMode === 'driver'
                ? 'Demo Trip Earning (Banjul → Serrekunda)'
                : 'Demo Wallet Balance (Local)',
            type: activeMode === 'driver' ? 'ride_earning' : 'topup',
            status: 'demo',
            amount: activeMode === 'driver' ? 300 : 1500,
          },
        ],
      });
      if (activeMode === 'driver') {
        setEarnings({ daily_series: GUEST_DAILY_SERIES });
      }
      return;
    }
    if (!token) return;
    setRefreshing(true);
    try {
      const ov = await api(`/api/payments/overview?wallet_type=${activeMode}`, { token });
      setOverview(ov);
      if (ov.payout_bank) {
        setBankName(ov.payout_bank.bank_name || '');
        setAccountNumber(ov.payout_bank.account_number || '');
        setAccountName(ov.payout_bank.account_name || '');
      }
      if (activeMode === 'driver') {
        const earn = await api('/api/driver/earnings', { token });
        setEarnings(earn);
      }
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    load();
  }, [token, isGuest, activeMode, driverProfile?.driver_wallet_balance]);

  const handleProviderTopup = async (provider: 'wave' | 'aps_wallet' | 'stripe' | 'paystack') => {
    if (isGuest) {
      Alert.alert('Guest Mode', `Demo mode does not process real ${provider} payments.`);
      return;
    }
    if (!token) return;
    try {
      const res = await api('/api/payments/wallet/topup', {
        method: 'POST',
        token,
        body: { amount: Number(topupAmount) || 250, provider },
      });
      Alert.alert('Payment Initialized', JSON.stringify(res));
    } catch (err: any) {
      Alert.alert('Payment Provider Notice', err.message);
    }
  };

  const handleSandboxCredit = async () => {
    if (isGuest) {
      Alert.alert('Guest Mode', 'Guest wallet balance is read-only demo data.');
      return;
    }
    if (!token) return;
    try {
      await api('/api/payments/wallet/sandbox-credit', {
        method: 'POST',
        token,
        body: { amount: Number(topupAmount) || 5000 },
      });
      await refreshSession();
      await load();
      Alert.alert('Sandbox Credit Added', 'Test wallet balance updated.');
    } catch (err: any) {
      Alert.alert('Error', err.message);
    }
  };

  const handleWithdraw = async () => {
    if (isGuest) {
      Alert.alert('Guest Mode', 'Demo mode does not submit real bank payouts.');
      return;
    }
    if (!token) return;
    try {
      await api('/api/payments/withdrawals', {
        method: 'POST',
        token,
        body: {
          amount: Number(withdrawAmount),
          bank_name: bankName,
          account_number: accountNumber,
          account_name: accountName,
        },
      });
      setWithdrawAmount('');
      await load();
      Alert.alert('Withdrawal Requested', 'Your payout request has been submitted to Operations.');
    } catch (err: any) {
      Alert.alert('Withdrawal Error', err.message);
    }
  };

  const balance =
    activeMode === 'driver'
      ? overview?.driver_wallet_balance || 0
      : overview?.passenger_wallet_balance || 0;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
      >
        <Text style={[styles.title, { fontFamily: FONTS.extraBold }]}>
          {activeMode === 'driver' ? "Today's Earnings & Wallet" : 'TunksGo Wallet'}
        </Text>

        {/* Balance Card */}
        <View style={styles.balanceCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={styles.balanceLabel}>
              {activeMode === 'driver' ? 'Available Driver Payout Balance' : 'TunksGo Passenger Balance'}
            </Text>
            <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="wallet" size={18} color="#FFFFFF" />
            </View>
          </View>
          <Text style={[styles.balanceVal, { fontFamily: FONTS.extraBold }]}>
            {currency.symbol}
            {Number(balance).toLocaleString()}
          </Text>
          {activeMode === 'driver' && (
            <Text style={styles.balanceSub}>
              Ride Earnings: {currency.symbol}
              {Number(overview?.driver_total_earnings || 0).toLocaleString()} • Courier Earnings:{' '}
              {currency.symbol}
              {Number(courierEarningsTotal).toLocaleString()} ({courierCompletedCount} deliveries)
            </Text>
          )}
        </View>

        {activeMode === 'passenger' ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Top Up Wallet</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={topupAmount}
              onChangeText={setTopupAmount}
              placeholder="Amount"
            />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1, minWidth: '45%' }]}
                onPress={() => handleProviderTopup('wave')}
              >
                <Text style={styles.primaryBtnText}>Wave Mobile Money</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1, minWidth: '45%', backgroundColor: COLORS.secondary }]}
                onPress={() => handleProviderTopup('aps_wallet')}
              >
                <Text style={styles.primaryBtnText}>APS Wallet</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryBtn, { flex: 1, minWidth: '45%' }]}
                onPress={() => handleProviderTopup('paystack')}
              >
                <Text style={styles.secondaryBtnText}>Paystack</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryBtn, { flex: 1, minWidth: '45%' }]}
                onPress={() => handleProviderTopup('stripe')}
              >
                <Text style={styles.secondaryBtnText}>Stripe Card</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={[styles.secondaryBtn, { marginTop: 10 }]} onPress={handleSandboxCredit}>
              <Text style={styles.secondaryBtnText}>+ Add Sandbox Test Credit (Dev Only)</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Driver Earnings Chart */}
            {earnings?.daily_series?.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>7-Day Earnings</Text>
                <View style={styles.chartRow}>
                  {earnings.daily_series.map((d: any) => {
                    const max = Math.max(...earnings.daily_series.map((x: any) => x.earnings), 1);
                    const h = Math.max(12, Math.round((d.earnings / max) * 80));
                    return (
                      <View key={d.day} style={{ alignItems: 'center', flex: 1 }}>
                        <View style={[styles.bar, { height: h }]} />
                        <Text style={{ fontSize: 10, color: COLORS.textMuted, marginTop: 4 }}>
                          {d.day.slice(5)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Driver Withdrawal Form */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Request Bank Payout</Text>
              <View style={{ gap: 8 }}>
                <TextInput
                  style={styles.input}
                  placeholder="Amount to withdraw"
                  keyboardType="numeric"
                  value={withdrawAmount}
                  onChangeText={setWithdrawAmount}
                />
                <TextInput style={styles.input} placeholder="Bank Name" value={bankName} onChangeText={setBankName} />
                <TextInput
                  style={styles.input}
                  placeholder="Account Number"
                  keyboardType="numeric"
                  value={accountNumber}
                  onChangeText={setAccountNumber}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Account Name"
                  value={accountName}
                  onChangeText={setAccountName}
                />
                <TouchableOpacity style={styles.primaryBtn} onPress={handleWithdraw}>
                  <Text style={styles.primaryBtnText}>Request Withdrawal</Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        )}

        {/* Transactions */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Transaction History</Text>
          {(overview?.transactions || []).length === 0 ? (
            <Text style={styles.muted}>No transactions yet in {activeMode} wallet.</Text>
          ) : (
            (overview?.transactions || []).map((t: any) => (
              <View key={t.id} style={styles.txnRow}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: COLORS.text }}>{t.description}</Text>
                  <Text style={styles.muted}>{t.type} • {t.status}</Text>
                </View>
                <Text
                  style={{
                    fontWeight: '800',
                    color: t.amount >= 0 ? COLORS.success : COLORS.danger,
                  }}
                >
                  {t.amount >= 0 ? '+' : ''}
                  {currency.symbol}
                  {Number(t.amount).toLocaleString()}
                </Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.lightBg },
  scroll: { padding: 16, gap: 14, width: '100%', maxWidth: 680, alignSelf: 'center' },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  balanceCard: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.lg,
    padding: 22,
    ...SHADOW,
  },
  balanceLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '600' },
  balanceVal: { color: '#fff', fontSize: 32, fontWeight: '800', marginTop: 6 },
  balanceSub: { color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 6 },
  card: {
    backgroundColor: '#fff',
    borderRadius: RADIUS.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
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
  secondaryBtnText: { color: COLORS.primary, fontWeight: '700', fontSize: 13 },
  muted: { fontSize: 13, color: COLORS.textMuted },
  txnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  chartRow: { flexDirection: 'row', alignItems: 'flex-end', height: 105, gap: 6, paddingTop: 10 },
  bar: { width: 20, borderRadius: 6, backgroundColor: COLORS.primary },
});

