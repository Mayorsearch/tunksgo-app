import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Alert,
  AppState,
  ActivityIndicator,
  Linking,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';
import { ModeSwitcher } from '../components/ModeSwitcher';
import { DriverMarker, MapCoord, RideMap } from '../components/RideMap';
import { RideChatModal } from '../components/RideChatModal';
import { api } from '../services/api';
import { calculateBearingDeg, interpolateRoute } from '../guest/rideSimulation';
import { DEFAULT_COUNTRY, formatCurrency } from '../config/country';
import { COURIER_STATUS_LABELS, CourierStatus } from '../types/courier';

const REQUIRED_DOCS = [
  { key: 'national_id', label: 'Gambia National ID / Passport (KYC)' },
  { key: 'drivers_license', label: "Gambia Driver's Licence (GRA / GPF)" },
  { key: 'vehicle_registration', label: 'GRA Vehicle Registration / Logbook' },
  { key: 'vehicle_insurance', label: 'Gambia Motor Insurance Certificate' },
  { key: 'roadworthiness', label: 'GPF Roadworthiness Certificate' },
  { key: 'profile_photo', label: 'Live Profile Photograph (Selfie KYC)' },
] as const;

export function DriverHomeScreen() {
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
    currency,
    currentLocation,
    refreshLocation,
    refreshSession,
    guestDriverStats,
    courierEarningsTotal,
    setGuestDriverOnline,
    recordGuestRideCompletion,
    recordGuestCourierCompletion,
  } = useApp();

  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [showKycPanel, setShowKycPanel] = useState(false);

  const [stats, setStats] = useState<any>(null);
  const [documents, setDocuments] = useState<any[]>([]);
  const [availableRides, setAvailableRides] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  // Setup form state
  const [make, setMake] = useState(driverProfile?.vehicle_make || '');
  const [model, setModel] = useState(driverProfile?.vehicle_model || '');
  const [year, setYear] = useState(String(driverProfile?.vehicle_year || '2021'));
  const [color, setColor] = useState(driverProfile?.vehicle_color || '');
  const [plate, setPlate] = useState(driverProfile?.plate_number || '');
  const [category, setCategory] = useState<'Economy' | 'Comfort' | 'Premium' | 'XL'>(
    driverProfile?.vehicle_category || 'Economy'
  );
  const [licenseNo, setLicenseNo] = useState(driverProfile?.license_number || '');
  const [licenseExpiry, setLicenseExpiry] = useState(driverProfile?.license_expiry || '');
  const [insuranceExpiry, setInsuranceExpiry] = useState(driverProfile?.insurance_expiry || '');

  // Chat modal
  const [chatOpen, setChatOpen] = useState(false);
  const [driverSimMarker, setDriverSimMarker] = useState<DriverMarker | null>(null);
  const [driverRoute, setDriverRoute] = useState<MapCoord[]>([]);
  const { width, height: screenHeight } = useWindowDimensions();
  const isNarrow = width < 360;
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!driverProfile) return;
    setMake((prev: string) => prev || driverProfile.vehicle_make || '');
    setModel((prev: string) => prev || driverProfile.vehicle_model || '');
    setYear((prev: string) => (driverProfile.vehicle_year ? String(driverProfile.vehicle_year) : prev));
    setColor((prev: string) => prev || driverProfile.vehicle_color || '');
    setPlate((prev: string) => prev || driverProfile.plate_number || '');
    if (driverProfile.vehicle_category) setCategory(driverProfile.vehicle_category);
    setLicenseNo((prev: string) => prev || driverProfile.license_number || '');
  }, [driverProfile]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  const loadDriverData = async () => {
    if (isGuest) {
      setStats(guestDriverStats);
      setAvailableRides([]);
      return;
    }
    if (!token) return;
    try {
      const res = await api('/api/driver/profile', { token });
      setStats(res.stats);
      setDocuments(res.documents || []);
      if (res.driver_profile?.verification_status === 'approved' && res.driver_profile?.is_online) {
        const avail = await api('/api/rides/available', { token });
        setAvailableRides(avail.rides || []);
      } else {
        setAvailableRides([]);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadDriverData();
  }, [token, isGuest, driverProfile?.verification_status, driverProfile?.is_online, incomingRequests.length, guestDriverStats]);

  // Bounded available-rides sync while driver is online, approved, idle & foregrounded (works without WebSocket)
  useEffect(() => {
    if (
      isGuest ||
      !token ||
      driverProfile?.verification_status !== 'approved' ||
      !driverProfile?.is_online ||
      activeRide ||
      activeCourier
    ) {
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const pollAvailable = async () => {
      if (cancelled || inFlight || AppState.currentState !== 'active') return;
      inFlight = true;
      try {
        const avail = await api('/api/rides/available', { token });
        if (!cancelled) setAvailableRides(avail.rides || []);
      } catch {
        // ignore transient network errors
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(pollAvailable, 8000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    token,
    isGuest,
    driverProfile?.verification_status,
    driverProfile?.is_online,
    activeRide?.id,
    activeCourier?.id,
  ]);

  const handleSaveVehicle = async () => {
    if (!token) return;
    setLoading(true);
    try {
      await api('/api/driver/setup', {
        method: 'PUT',
        token,
        body: {
          vehicle_make: make,
          vehicle_model: model,
          vehicle_year: Number(year) || 2020,
          vehicle_color: color,
          plate_number: plate,
          vehicle_category: category,
          license_number: licenseNo,
          license_expiry: licenseExpiry || undefined,
          insurance_expiry: insuranceExpiry || undefined,
        },
      });
      await refreshSession();
      Alert.alert('Saved', 'Vehicle & license details saved.');
    } catch (err: any) {
      Alert.alert('Setup Error', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleUploadDoc = async (docType: string) => {
    if (!token) return;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.7,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];

      const form = new FormData();
      form.append('doc_type', docType);
      if (Platform.OS === 'web') {
        const blob = await fetch(asset.uri).then((r) => r.blob());
        form.append('file', blob, `${docType}.jpg`);
      } else {
        form.append('file', {
          uri: asset.uri,
          name: `${docType}.jpg`,
          type: asset.mimeType || 'image/jpeg',
        } as any);
      }

      await api('/api/driver/documents', {
        method: 'POST',
        token,
        body: form,
        isFormData: true,
      });
      await loadDriverData();
      Alert.alert('Uploaded', 'Document uploaded successfully.');
    } catch (err: any) {
      Alert.alert('Upload Failed', err.message);
    }
  };

  const handleSubmitVerification = async () => {
    if (!token) return;
    setLoading(true);
    try {
      await api('/api/driver/submit-verification', { method: 'POST', token });
      await refreshSession();
      await loadDriverData();
      Alert.alert('Submitted', 'Your documents are now pending admin verification.');
    } catch (err: any) {
      Alert.alert('Cannot Submit', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleOnline = async () => {
    setStatusNotice('');
    if (!driverProfile) return;
    if (isGuest) {
      const nextOnline = !driverProfile.is_online;
      if (
        !nextOnline &&
        ((activeRide && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(activeRide.status)) ||
          (activeCourier && !['delivered', 'cancelled'].includes(activeCourier.status)))
      ) {
        setStatusNotice('Complete your active trip before going offline.');
        return;
      }
      setGuestDriverOnline(nextOnline);
      return;
    }
    if (!token) return;
    const nextOnline = !driverProfile.is_online;
    const coords = nextOnline ? await refreshLocation() : null;
    try {
      await api('/api/driver/toggle-online', {
        method: 'POST',
        token,
        body: {
          is_online: nextOnline,
          lat: coords?.lat,
          lng: coords?.lng,
        },
      });
      await refreshSession();
      await loadDriverData();
    } catch (err: any) {
      setStatusNotice(err.message || 'Could not update online status');
      Alert.alert('Cannot Change Status', err.message);
    }
  };

  const handleAcceptRide = async (rideId: string) => {
    if (isGuest) {
      const req = incomingRequests.find((r) => r.id === rideId);
      if (!req) return;
      removeIncomingRequest(rideId);
      const startPos: MapCoord = { lat: req.pickup_lat + 0.008, lng: req.pickup_lng + 0.006 };
      const approach = interpolateRoute(startPos, { lat: req.pickup_lat, lng: req.pickup_lng }, 6);
      setDriverRoute(approach);
      setDriverSimMarker({ ...startPos, heading: calculateBearingDeg(startPos, approach[1]) });
      setActiveRide({ ...req, driver_id: 'guest_driver', status: 'accepted' });
      return;
    }
    if (!token) return;
    try {
      const res = await api(`/api/rides/${rideId}/accept`, { method: 'POST', token });
      removeIncomingRequest(rideId);
      setActiveRide(res.ride);
    } catch (err: any) {
      Alert.alert('Unavailable', err.message);
      removeIncomingRequest(rideId);
      loadDriverData();
    }
  };

  const handleAdvanceStatus = async (status: 'arriving' | 'arrived' | 'in_progress' | 'completed') => {
    if (!activeRide) return;
    if (isGuest) {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      const updated = { ...activeRide, status };
      setActiveRide(updated);

      if (status === 'arriving' && driverRoute.length > 1) {
        let idx = 0;
        intervalRef.current = setInterval(() => {
          idx += 1;
          if (idx < driverRoute.length) {
            setDriverSimMarker({
              ...driverRoute[idx],
              heading: calculateBearingDeg(driverRoute[idx - 1], driverRoute[idx]),
            });
          } else if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
          }
        }, 700);
      } else if (status === 'in_progress') {
        const tripPts = interpolateRoute(
          { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng },
          { lat: activeRide.dropoff_lat, lng: activeRide.dropoff_lng },
          8
        );
        setDriverRoute(tripPts);
        let idx = 0;
        intervalRef.current = setInterval(() => {
          idx += 1;
          if (idx < tripPts.length) {
            setDriverSimMarker({
              ...tripPts[idx],
              heading: calculateBearingDeg(tripPts[idx - 1], tripPts[idx]),
            });
          } else if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
          }
        }, 750);
      } else if (status === 'completed') {
        setDriverRoute([]);
        setDriverSimMarker(null);
        recordGuestRideCompletion(updated, 'driver');
      }
      return;
    }
    if (!token) return;
    try {
      const res = await api(`/api/rides/${activeRide.id}/status`, {
        method: 'POST',
        token,
        body: { status },
      });
      setActiveRide(res.ride);
      if (status === 'completed') {
        await refreshSession();
        await loadDriverData();
      }
    } catch (err: any) {
      Alert.alert('Update Failed', err.message);
    }
  };

  const handleAdvanceCourier = async (nextStatus: CourierStatus) => {
    if (!activeCourier) return;
    setPinError('');

    if (!isGuest && token) {
      try {
        if (nextStatus === 'delivered') {
          const res = await api(`/api/courier/${activeCourier.id}/verify-pin`, {
            method: 'POST',
            token,
            body: { pin: pinInput.trim() },
          });
          setActiveCourier({ ...activeCourier, ...res.delivery, messages: activeCourier.messages || [] });
          setPinInput('');
          await refreshSession();
          await loadDriverData();
          return;
        }
        const res = await api(`/api/courier/${activeCourier.id}/status`, {
          method: 'POST',
          token,
          body: { status: nextStatus },
        });
        setActiveCourier({ ...activeCourier, ...res.delivery, messages: activeCourier.messages || [] });
        return;
      } catch (err: any) {
        setPinError(err.message);
        return;
      }
    }

    if (nextStatus === 'delivered') {
      if (pinInput.trim() !== activeCourier.confirmation_pin) {
        setPinError(`Incorrect PIN. Demo confirmation PIN is ${activeCourier.confirmation_pin}.`);
        return;
      }
      const done = { ...activeCourier, status: 'delivered' as const, pin_verified: true };
      setActiveCourier(done);
      setDriverRoute([]);
      setDriverSimMarker(null);
      setPinInput('');
      recordGuestCourierCompletion(done, 'driver');
      return;
    }

    setActiveCourier({ ...activeCourier, status: nextStatus });
    if (nextStatus === 'heading_to_pickup') {
      const startPos = { lat: activeCourier.pickup_lat + 0.008, lng: activeCourier.pickup_lng + 0.006 };
      const pts = interpolateRoute(startPos, { lat: activeCourier.pickup_lat, lng: activeCourier.pickup_lng }, 6);
      setDriverRoute(pts);
      setDriverSimMarker({ ...pts[0], heading: calculateBearingDeg(pts[0], pts[1]) });
    } else if (nextStatus === 'in_transit') {
      const pts = interpolateRoute(
        { lat: activeCourier.pickup_lat, lng: activeCourier.pickup_lng },
        { lat: activeCourier.recipient_lat, lng: activeCourier.recipient_lng },
        8
      );
      setDriverRoute(pts);
      setDriverSimMarker({ ...pts[0], heading: calculateBearingDeg(pts[0], pts[1]) });
    }
  };

  const handleSendChat = async (text: string) => {
    if (activeCourier) {
      const msg = {
        id: `dcmsg_${Date.now()}`,
        sender_role: 'driver' as const,
        message: text,
        created_at: new Date().toISOString(),
        status: 'sent' as const,
      };
      setActiveCourier((curr) => (curr ? { ...curr, messages: [...curr.messages, msg] } : curr));
      return;
    }
    if (!activeRide) return;
    if (isGuest) {
      const msg = {
        id: `gmsg_${Date.now()}`,
        sender_role: 'driver' as const,
        message: text,
        created_at: new Date().toISOString(),
      };
      setActiveRide((curr: any) =>
        curr ? { ...curr, messages: [...(curr.messages || []), msg] } : curr
      );
      timersRef.current.push(
        setTimeout(() => {
          const reply = {
            id: `gmsg_reply_${Date.now()}`,
            sender_role: 'passenger' as const,
            message: 'Thanks! I am waiting right by the entrance.',
            created_at: new Date().toISOString(),
          };
          setActiveRide((curr: any) =>
            curr ? { ...curr, messages: [...(curr.messages || []), reply] } : curr
          );
        }, 900)
      );
      return;
    }
    if (!token) return;
    const res = await api(`/api/rides/${activeRide.id}/messages`, {
      method: 'POST',
      token,
      body: { message: text },
    });
    setActiveRide((curr: any) =>
      curr ? { ...curr, messages: [...(curr.messages || []), res.message] } : curr
    );
  };

  const openExternalNav = (lat: number, lng: number) => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    Linking.openURL(url).catch(() => {});
  };

  const isApproved = driverProfile?.verification_status === 'approved';
  const allRequests = [
    ...incomingRequests,
    ...availableRides.filter((a) => !incomingRequests.some((i) => i.id === a.id)),
  ];

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Header + Mode Switcher */}
        <View style={[styles.header, isNarrow && styles.headerStacked]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Driver Hub</Text>
            <Text style={styles.muted}>
              {isApproved
                ? driverProfile?.is_online
                  ? 'You are Online & visible'
                  : 'You are Offline'
                : `Verification: ${driverProfile?.verification_status || 'not_submitted'}`}
            </Text>
          </View>
          <View style={{ width: isNarrow ? '100%' : 184 }}>
            <ModeSwitcher compact />
          </View>
        </View>

        {/* VERIFICATION GATE */}
        {!isApproved ? (
          <View style={styles.card}>
            <View style={styles.statusBanner}>
              <Ionicons name="shield-checkmark" size={22} color={COLORS.primary} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: COLORS.text }}>
                  Status: {(driverProfile?.verification_status || 'not_submitted').toUpperCase()}
                </Text>
                <Text style={styles.muted}>
                  {driverProfile?.verification_status === 'pending'
                    ? 'Your application is under review by TunksGo Operations.'
                    : driverProfile?.verification_status === 'rejected'
                    ? `Rejected: ${driverProfile.rejection_reason}`
                    : 'Complete your vehicle setup and upload required documents to start driving.'}
                </Text>
              </View>
            </View>

            {statusNotice ? (
              <View style={{ backgroundColor: '#FEF2F2', borderColor: '#FCA5A5', borderWidth: 1, borderRadius: 12, padding: 10 }}>
                <Text style={{ color: COLORS.danger, fontFamily: FONTS.bold, fontSize: 12 }}>{statusNotice}</Text>
              </View>
            ) : null}

            {/* Gambia KYC & Vehicle Compliance Card */}
            <View style={styles.card}>
              <TouchableOpacity
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                onPress={() => setShowKycPanel((v) => !v)}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                  <Ionicons name="shield-checkmark" size={20} color={COLORS.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
                      Gambia KYC & Vehicle Docs
                    </Text>
                    <Text style={styles.muted}>
                      {(driverProfile?.verification_status || 'approved').toUpperCase()} • {driverProfile?.plate_number || 'BJL Plate'}
                    </Text>
                  </View>
                </View>
                <Ionicons name={showKycPanel ? 'chevron-up' : 'chevron-down'} size={18} color={COLORS.textMuted} />
              </TouchableOpacity>

              {showKycPanel && (
                <View style={{ gap: 8, marginTop: 12 }}>
                  {REQUIRED_DOCS.map((doc) => {
                    const uploaded = documents.find((d) => d.doc_type === doc.key);
                    return (
                      <TouchableOpacity
                        key={doc.key}
                        style={styles.docRow}
                        onPress={() =>
                          isGuest
                            ? setStatusNotice('Document upload requires a signed-in Driver account.')
                            : handleUploadDoc(doc.key)
                        }
                      >
                        <Ionicons
                          name={uploaded || isGuest ? 'checkmark-circle' : 'cloud-upload-outline'}
                          size={20}
                          color={uploaded || isGuest ? COLORS.success : COLORS.primary}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontWeight: '700', fontFamily: FONTS.bold, color: COLORS.text, fontSize: 13 }}>
                            {doc.label}
                          </Text>
                          <Text style={styles.muted}>
                            {uploaded ? `Uploaded: ${uploaded.file_name}` : isGuest ? 'Demo Verified (The Gambia)' : 'Tap to upload'}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            <Text style={styles.sectionTitle}>1. Vehicle & Licence Setup</Text>
            <View style={{ gap: 8 }}>
              <TextInput style={styles.input} placeholder="Vehicle Make (e.g. Toyota)" value={make} onChangeText={setMake} />
              <TextInput style={styles.input} placeholder="Vehicle Model (e.g. Corolla)" value={model} onChangeText={setModel} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput style={[styles.input, { flex: 1 }]} placeholder="Year" keyboardType="numeric" value={year} onChangeText={setYear} />
                <TextInput style={[styles.input, { flex: 1 }]} placeholder="Color" value={color} onChangeText={setColor} />
              </View>
              <TextInput style={styles.input} placeholder="Plate Number (e.g. BJL 4021 G)" value={plate} onChangeText={setPlate} />
              <TextInput style={styles.input} placeholder="Driver's Licence Number" value={licenseNo} onChangeText={setLicenseNo} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="Licence Expiry (YYYY-MM-DD)"
                  value={licenseExpiry}
                  onChangeText={setLicenseExpiry}
                />
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="Insurance Expiry (YYYY-MM-DD)"
                  value={insuranceExpiry}
                  onChangeText={setInsuranceExpiry}
                />
              </View>

              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                {(['Economy', 'Comfort', 'Premium', 'XL'] as const).map((cat) => (
                  <TouchableOpacity
                    key={cat}
                    style={[styles.catPill, category === cat && styles.catPillActive]}
                    onPress={() => setCategory(cat)}
                  >
                    <Text style={{ fontWeight: '700', fontSize: 12, color: category === cat ? '#fff' : COLORS.text }}>
                      {cat}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity style={styles.secondaryBtn} onPress={handleSaveVehicle} disabled={loading}>
                <Text style={styles.secondaryBtnText}>Save Vehicle Details</Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.sectionTitle, { marginTop: 18 }]}>
              2. Gambia KYC & Vehicle Documents (Required by Law)
            </Text>
            <Text style={[styles.muted, { marginBottom: 8 }]}>
              Required under The Gambia Motor Traffic Act & GRA regulations before going online.
            </Text>
            <View style={{ gap: 8 }}>
              {REQUIRED_DOCS.map((doc) => {
                const uploaded = documents.find((d) => d.doc_type === doc.key);
                return (
                  <TouchableOpacity
                    key={doc.key}
                    style={styles.docRow}
                    onPress={() => handleUploadDoc(doc.key)}
                  >
                    <Ionicons
                      name={uploaded ? 'checkmark-circle' : 'cloud-upload-outline'}
                      size={22}
                      color={uploaded ? COLORS.success : COLORS.primary}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '700', color: COLORS.text }}>{doc.label}</Text>
                      <Text style={styles.muted}>
                        {uploaded ? `Uploaded: ${uploaded.file_name}` : 'Tap to select image'}
                      </Text>
                    </View>
                    <Text style={{ color: COLORS.primary, fontWeight: '700', fontSize: 13 }}>
                      {uploaded ? 'Replace' : 'Upload'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 16 }]}
              onPress={handleSubmitVerification}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryBtnText}>Submit for Verification</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          /* APPROVED DRIVER DASHBOARD */
          <>
            {/* Online/Offline Hero Card */}
            <View style={[styles.heroCard, { backgroundColor: driverProfile.is_online ? COLORS.primary : '#171321' }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View>
                  <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800', fontFamily: FONTS.extraBold }}>
                    {driverProfile.is_online ? "You're Online" : "You're Offline"}
                  </Text>
                  <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, fontFamily: FONTS.medium }}>
                    {driverProfile.is_online ? 'Looking for ride requests...' : 'Go online to receive rides'}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[
                    styles.onlineToggle,
                    { backgroundColor: driverProfile.is_online ? COLORS.success : '#fff' },
                  ]}
                  onPress={handleToggleOnline}
                >
                  <Text
                    style={{
                      fontWeight: '800',
                      color: driverProfile.is_online ? '#fff' : COLORS.text,
                    }}
                  >
                    {driverProfile.is_online ? 'Go Offline' : 'Go Online'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.kpiRow}>
                <View style={styles.kpiItem}>
                  <Text style={styles.kpiVal}>
                    {currency.symbol}
                    {Number(stats?.today_earnings || 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiLabel}>Today</Text>
                </View>
                <View style={styles.kpiItem}>
                  <Text style={styles.kpiVal}>{driverProfile.completed_trips || 0}</Text>
                  <Text style={styles.kpiLabel}>Trips</Text>
                </View>
                <View style={styles.kpiItem}>
                  <Text style={styles.kpiVal}>★ {driverProfile.rating_avg || 5.0}</Text>
                  <Text style={styles.kpiLabel}>Rating</Text>
                </View>
                <View style={styles.kpiItem}>
                  <Text style={styles.kpiVal}>
                    {formatCurrency(courierEarningsTotal)}
                  </Text>
                  <Text style={styles.kpiLabel}>Courier</Text>
                </View>
                <View style={styles.kpiItem}>
                  <Text style={styles.kpiVal}>
                    {formatCurrency(driverProfile.cash_commission_owed || 0)}
                  </Text>
                  <Text style={styles.kpiLabel}>Cash Due</Text>
                </View>
              </View>
            </View>

            {statusNotice ? (
              <View style={{ backgroundColor: '#FEF2F2', borderColor: '#FCA5A5', borderWidth: 1, borderRadius: 12, padding: 10 }}>
                <Text style={{ color: COLORS.danger, fontFamily: FONTS.bold, fontSize: 12 }}>{statusNotice}</Text>
              </View>
            ) : null}

            {/* Gambia KYC & Vehicle Compliance Card */}
            <View style={styles.card}>
              <TouchableOpacity
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                onPress={() => setShowKycPanel((v) => !v)}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                  <Ionicons name="shield-checkmark" size={20} color={COLORS.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
                      Gambia KYC & Vehicle Docs
                    </Text>
                    <Text style={styles.muted}>
                      {(driverProfile?.verification_status || 'approved').toUpperCase()} • {driverProfile?.plate_number || 'BJL Plate'}
                    </Text>
                  </View>
                </View>
                <Ionicons name={showKycPanel ? 'chevron-up' : 'chevron-down'} size={18} color={COLORS.textMuted} />
              </TouchableOpacity>

              {showKycPanel && (
                <View style={{ gap: 8, marginTop: 12 }}>
                  {REQUIRED_DOCS.map((doc) => {
                    const uploaded = documents.find((d) => d.doc_type === doc.key);
                    return (
                      <TouchableOpacity
                        key={doc.key}
                        style={styles.docRow}
                        onPress={() =>
                          isGuest
                            ? setStatusNotice('Document upload requires a signed-in Driver account.')
                            : handleUploadDoc(doc.key)
                        }
                      >
                        <Ionicons
                          name={uploaded || isGuest ? 'checkmark-circle' : 'cloud-upload-outline'}
                          size={20}
                          color={uploaded || isGuest ? COLORS.success : COLORS.primary}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontWeight: '700', fontFamily: FONTS.bold, color: COLORS.text, fontSize: 13 }}>
                            {doc.label}
                          </Text>
                          <Text style={styles.muted}>
                            {uploaded ? `Uploaded: ${uploaded.file_name}` : isGuest ? 'Demo Verified (The Gambia)' : 'Tap to upload'}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            <RideMap
              center={currentLocation || (isGuest ? DEFAULT_COUNTRY.defaultCenter : null)}
              pickup={
                activeCourier
                  ? { lat: activeCourier.pickup_lat, lng: activeCourier.pickup_lng }
                  : activeRide
                  ? { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng }
                  : null
              }
              dropoff={
                activeCourier
                  ? { lat: activeCourier.recipient_lat, lng: activeCourier.recipient_lng }
                  : activeRide
                  ? { lat: activeRide.dropoff_lat, lng: activeRide.dropoff_lng }
                  : null
              }
              routePoints={driverRoute}
              driverLocation={
                driverSimMarker ||
                (!isGuest && driverProfile?.is_online && currentLocation
                  ? { lat: currentLocation.lat, lng: currentLocation.lng }
                  : null)
              }
              height={width >= 768 ? 320 : Math.min(300, Math.max(220, Math.round(screenHeight * 0.33)))}
              isSimulated={isGuest}
              onRecenterUser={refreshLocation}
            />

            {/* ACTIVE COURIER DELIVERY CONTROLS */}
            {activeCourier ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>
                  Active Courier • {COURIER_STATUS_LABELS[activeCourier.status]}
                </Text>
                <Text style={{ fontWeight: '700', fontSize: 15 }}>
                  {activeCourier.package_type} ({activeCourier.package_size}, {activeCourier.package_weight_kg} kg)
                </Text>
                <Text style={styles.muted}>Pickup: {activeCourier.pickup_address}</Text>
                <Text style={styles.muted}>
                  Recipient: {activeCourier.recipient_name} ({activeCourier.recipient_phone})
                </Text>
                <Text style={styles.muted}>Dropoff: {activeCourier.recipient_address}</Text>
                <Text style={{ fontWeight: '800', fontSize: 15, marginTop: 6, color: COLORS.success }}>
                  Courier Payout: {formatCurrency(activeCourier.courier_payout)}
                </Text>

                <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    onPress={() =>
                      openExternalNav(
                        ['package_collected', 'in_transit', 'approaching_recipient'].includes(activeCourier.status)
                          ? activeCourier.recipient_lat
                          : activeCourier.pickup_lat,
                        ['package_collected', 'in_transit', 'approaching_recipient'].includes(activeCourier.status)
                          ? activeCourier.recipient_lng
                          : activeCourier.pickup_lng
                      )
                    }
                  >
                    <Ionicons name="navigate" size={16} color={COLORS.primary} />
                    <Text style={styles.secondaryBtnText}>Navigate</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={() => setChatOpen(true)}>
                    <Ionicons name="chatbubble-ellipses" size={16} color={COLORS.primary} />
                    <Text style={styles.secondaryBtnText}>Chat</Text>
                  </TouchableOpacity>
                </View>

                <View style={{ marginTop: 12, gap: 8 }}>
                  {activeCourier.status === 'courier_assigned' && (
                    <TouchableOpacity style={styles.primaryBtn} onPress={() => handleAdvanceCourier('heading_to_pickup')}>
                      <Text style={styles.primaryBtnText}>Head to Pickup</Text>
                    </TouchableOpacity>
                  )}
                  {activeCourier.status === 'heading_to_pickup' && (
                    <TouchableOpacity style={styles.primaryBtn} onPress={() => handleAdvanceCourier('arrived_at_pickup')}>
                      <Text style={styles.primaryBtnText}>Arrived at Pickup</Text>
                    </TouchableOpacity>
                  )}
                  {activeCourier.status === 'arrived_at_pickup' && (
                    <TouchableOpacity style={styles.primaryBtn} onPress={() => handleAdvanceCourier('package_collected')}>
                      <Text style={styles.primaryBtnText}>Confirm Package Collected</Text>
                    </TouchableOpacity>
                  )}
                  {activeCourier.status === 'package_collected' && (
                    <TouchableOpacity style={styles.primaryBtn} onPress={() => handleAdvanceCourier('in_transit')}>
                      <Text style={styles.primaryBtnText}>Start Delivery Transit</Text>
                    </TouchableOpacity>
                  )}
                  {activeCourier.status === 'in_transit' && (
                    <TouchableOpacity style={styles.primaryBtn} onPress={() => handleAdvanceCourier('approaching_recipient')}>
                      <Text style={styles.primaryBtnText}>Approaching Recipient</Text>
                    </TouchableOpacity>
                  )}
                  {activeCourier.status === 'approaching_recipient' && (
                    <View style={{ gap: 8 }}>
                      <Text style={styles.muted}>
                        Enter Recipient PIN to complete (Demo PIN: {activeCourier.confirmation_pin})
                      </Text>
                      {pinError ? <Text style={{ color: COLORS.danger, fontSize: 12, fontWeight: '700' }}>{pinError}</Text> : null}
                      <TextInput
                        style={styles.input}
                        value={pinInput}
                        onChangeText={setPinInput}
                        placeholder="4-digit Confirmation PIN"
                        keyboardType="numeric"
                        maxLength={4}
                      />
                      <TouchableOpacity
                        style={[styles.primaryBtn, { backgroundColor: COLORS.success }]}
                        onPress={() => handleAdvanceCourier('delivered')}
                      >
                        <Text style={styles.primaryBtnText}>Verify PIN & Complete Delivery</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  {activeCourier.status === 'delivered' && (
                    <TouchableOpacity style={styles.primaryBtn} onPress={() => setActiveCourier(null)}>
                      <Text style={styles.primaryBtnText}>Delivery Confirmed • Done</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ) : activeRide && activeRide.driver_id ? (
              <View style={[styles.card, { padding: 0, overflow: 'hidden' }]}>
                <View style={styles.tripBanner}>
                  <Text style={styles.tripBannerTitle}>
                    {activeRide.status === 'accepted' && 'Ride Accepted'}
                    {activeRide.status === 'arriving' && 'On My Way'}
                    {activeRide.status === 'arrived' && 'Arrived at Pickup'}
                    {activeRide.status === 'in_progress' && 'Trip in Progress'}
                    {activeRide.status === 'completed' && 'Trip Completed'}
                  </Text>
                  <Text style={styles.tripBannerSub}>
                    {activeRide.distance_km ? `${activeRide.distance_km} km • ` : ''}
                    {currency.symbol}{Number(activeRide.driver_payout).toLocaleString()} payout
                  </Text>
                </View>
                <View style={{ padding: 16 }}>
                  <Text style={{ fontWeight: '700', fontFamily: FONTS.bold, fontSize: 16, color: COLORS.text }}>
                    {activeRide.passenger?.full_name} • ★ {activeRide.passenger?.rating_avg}
                  </Text>
                  <Text style={[styles.muted, { marginTop: 6 }]}>
                    Pickup: {activeRide.pickup_address}
                  </Text>
                  <Text style={styles.muted}>Dropoff: {activeRide.dropoff_address}</Text>

                <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    onPress={() => {
                      if (activeRide.passenger?.phone) {
                        Linking.openURL(`tel:${activeRide.passenger.phone}`).catch(() => {});
                      } else {
                        Alert.alert('Passenger Phone', 'Use Chat to reach your passenger.');
                      }
                    }}
                  >
                    <Ionicons name="call" size={16} color={COLORS.primary} />
                    <Text style={styles.secondaryBtnText}>Call</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    onPress={() => setChatOpen(true)}
                  >
                    <Ionicons name="chatbubble-ellipses" size={16} color={COLORS.primary} />
                    <Text style={styles.secondaryBtnText}>Chat</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    onPress={() =>
                      openExternalNav(
                        activeRide.status === 'in_progress'
                          ? activeRide.dropoff_lat
                          : activeRide.pickup_lat,
                        activeRide.status === 'in_progress'
                          ? activeRide.dropoff_lng
                          : activeRide.pickup_lng
                      )
                    }
                  >
                    <Ionicons name="navigate" size={16} color={COLORS.primary} />
                    <Text style={styles.secondaryBtnText}>Navigate</Text>
                  </TouchableOpacity>
                </View>

                <View style={{ marginTop: 12 }}>
                  {activeRide.status === 'accepted' && (
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => handleAdvanceStatus('arriving')}
                    >
                      <Text style={styles.primaryBtnText}>On My Way to Pickup</Text>
                    </TouchableOpacity>
                  )}
                  {activeRide.status === 'arriving' && (
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => handleAdvanceStatus('arrived')}
                    >
                      <Text style={styles.primaryBtnText}>Confirm Arrived at Pickup</Text>
                    </TouchableOpacity>
                  )}
                  {activeRide.status === 'arrived' && (
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: COLORS.success }]}
                      onPress={() => handleAdvanceStatus('in_progress')}
                    >
                      <Text style={styles.primaryBtnText}>Confirm Pickup & Start Trip</Text>
                    </TouchableOpacity>
                  )}
                  {activeRide.status === 'in_progress' && (
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: COLORS.success }]}
                      onPress={() => handleAdvanceStatus('completed')}
                    >
                      <Text style={styles.primaryBtnText}>Complete Trip</Text>
                    </TouchableOpacity>
                  )}
                  {activeRide.status === 'completed' && (
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => setActiveRide(null)}
                    >
                      <Text style={styles.primaryBtnText}>Done • Back to Requests</Text>
                    </TouchableOpacity>
                  )}
                </View>
                </View>
              </View>
            ) : (
              /* INCOMING REQUESTS */
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>
                  Open Requests ({allRequests.length} Rides • {incomingCourierRequests.length} Courier)
                </Text>
                {allRequests.length === 0 && incomingCourierRequests.length === 0 ? (
                  <Text style={styles.muted}>
                    {driverProfile.is_online
                      ? 'No open requests right now.'
                      : 'Go online to start receiving Ride and Courier requests.'}
                  </Text>
                ) : (
                  <View style={{ gap: 12 }}>
                    {allRequests.map((req) => (
                      <View key={req.id} style={styles.requestCard}>
                        <View style={{ alignItems: 'center', marginBottom: 10 }}>
                          <View style={styles.reqPinHalo}>
                            <View style={styles.reqPinCore}>
                              <Ionicons name="location" size={22} color="#FFFFFF" />
                            </View>
                          </View>
                          <Text style={{ fontSize: 20, fontWeight: '800', fontFamily: FONTS.extraBold, color: COLORS.text, marginTop: 8 }}>
                            {req.distance_km} km
                          </Text>
                          <Text style={{ fontSize: 12, fontFamily: FONTS.medium, color: COLORS.textMuted }}>
                            {req.category} • +{currency.symbol}{Number(req.driver_payout).toLocaleString()} payout
                          </Text>
                        </View>
                        <View style={{ gap: 6, marginBottom: 6 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.success }} />
                            <Text style={[styles.muted, { flex: 1 }]} numberOfLines={1}>{req.pickup_address}</Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.danger }} />
                            <Text style={[styles.muted, { flex: 1 }]} numberOfLines={1}>{req.dropoff_address}</Text>
                          </View>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                          <TouchableOpacity
                            style={[styles.primaryBtn, { flex: 1 }]}
                            onPress={() => handleAcceptRide(req.id)}
                          >
                            <Text style={styles.primaryBtnText}>Accept Ride</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.secondaryBtn, { paddingHorizontal: 18 }]}
                            onPress={() => removeIncomingRequest(req.id)}
                          >
                            <Text style={styles.secondaryBtnText}>Decline</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                    {driverProfile.is_online &&
                      incomingCourierRequests.map((job) => (
                        <View key={job.id} style={styles.requestCard}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                            <Text style={{ fontWeight: '800', fontSize: 15, color: COLORS.secondary }}>
                              COURIER • {job.delivery_type} • {job.distance_km} km
                            </Text>
                            <Text style={{ fontWeight: '800', color: COLORS.success, fontSize: 16 }}>
                              +{formatCurrency(job.courier_payout)}
                            </Text>
                          </View>
                          <Text style={styles.muted}>
                            {job.package_type} ({job.package_size}) • {job.package_description}
                          </Text>
                          <Text style={styles.muted}>Pickup: {job.pickup_address}</Text>
                          <Text style={styles.muted}>Recipient: {job.recipient_address}</Text>
                          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                            <TouchableOpacity
                              style={[styles.primaryBtn, { flex: 1 }]}
                              onPress={() => {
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
                              }}
                            >
                              <Text style={styles.primaryBtnText}>Accept Courier</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.secondaryBtn, { paddingHorizontal: 18 }]}
                              onPress={() => removeIncomingCourierRequest(job.id)}
                            >
                              <Text style={styles.secondaryBtnText}>Reject</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                  </View>
                )}
              </View>
            )}
          </>
        )}
      </ScrollView>

      <RideChatModal
        visible={chatOpen}
        onClose={() => setChatOpen(false)}
        title={
          activeCourier
            ? activeCourier.recipient_name
            : activeRide?.passenger?.full_name || 'Chat with Passenger'
        }
        subtitle={
          activeCourier
            ? `Courier • ${activeCourier.package_type}`
            : activeRide
            ? `${activeRide.category} • ${activeRide.pickup_address}`
            : undefined
        }
        currentRole="driver"
        messages={activeCourier ? activeCourier.messages : activeRide?.messages || []}
        onSend={handleSendChat}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.lightBg },
  scroll: { padding: 16, gap: 14, width: '100%', maxWidth: 680, alignSelf: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  headerStacked: { flexDirection: 'column', alignItems: 'stretch' },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  muted: { fontSize: 13, color: COLORS.textMuted },
  card: {
    backgroundColor: '#fff',
    borderRadius: RADIUS.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  heroCard: { borderRadius: RADIUS.lg, padding: 18, ...SHADOW },
  onlineToggle: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: RADIUS.pill },
  kpiRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.2)',
  },
  kpiItem: { alignItems: 'center' },
  kpiVal: { color: '#fff', fontSize: 16, fontWeight: '800', fontFamily: FONTS.extraBold },
  kpiLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontFamily: FONTS.medium, marginTop: 2 },
  tripBanner: {
    backgroundColor: COLORS.primary,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  tripBannerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800', fontFamily: FONTS.extraBold },
  tripBannerSub: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontFamily: FONTS.medium, marginTop: 2 },
  reqPinHalo: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#EDE7FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reqPinCore: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBanner: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: COLORS.lightBg,
    padding: 12,
    borderRadius: RADIUS.md,
    marginBottom: 14,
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
  catPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.lightBg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  catPillActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  docRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.lightBg,
  },
  requestCard: {
    padding: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.lightBg,
  },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  secondaryBtn: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: COLORS.lightBg,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryBtnText: { color: COLORS.primary, fontWeight: '700', fontSize: 14 },
});

