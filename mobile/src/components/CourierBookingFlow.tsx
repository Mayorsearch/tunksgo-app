import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
  Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS, SHADOW } from '../theme';
import { DEFAULT_COUNTRY, formatCurrency, isValidPhoneForCountry, normalizePhoneInput } from '../config/country';
import { estimateCourierFareGmd, GUEST_DEMO_PLACES } from '../guest/guestData';
import {
  calculateBearingDeg,
  estimateDemoEtaMinutes,
  haversineDistanceKm,
  interpolateRoute,
} from '../guest/rideSimulation';
import {
  COURIER_STATUS_LABELS,
  CourierDeliveryType,
  CourierJob,
  CourierPackageType,
} from '../types/courier';
import { DriverMarker, MapCoord } from './RideMap';
import { RideChatModal } from './RideChatModal';
import { useApp } from '../context/AppContext';
import { confirmAction } from '../utils/confirm';
import { api, API_URL } from '../services/api';

const PACKAGE_TYPES: CourierPackageType[] = [
  'Documents',
  'Small parcel',
  'Medium parcel',
  'Large parcel',
  'Other',
];

interface CourierBookingFlowProps {
  onMapSync: (state: {
    pickup: MapCoord | null;
    dropoff: MapCoord | null;
    routePoints: MapCoord[];
    driverLocation: DriverMarker | null;
  }) => void;
}

export function CourierBookingFlow({ onMapSync }: CourierBookingFlowProps) {
  const {
    token,
    isGuest,
    activeCourier,
    setActiveCourier,
    recordGuestCourierCompletion,
    currentLocation,
    refreshLocation,
  } = useApp();

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [error, setError] = useState('');

  // Step 1: Pickup
  const [pickupAddress, setPickupAddress] = useState(GUEST_DEMO_PLACES[0].address);
  const [pickupCoord, setPickupCoord] = useState<MapCoord>(
    currentLocation || { lat: GUEST_DEMO_PLACES[0].lat, lng: GUEST_DEMO_PLACES[0].lng }
  );

  // Step 2: Recipient
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [recipientAddress, setRecipientAddress] = useState(GUEST_DEMO_PLACES[1].address);
  const [recipientCoord, setRecipientCoord] = useState<MapCoord>({
    lat: GUEST_DEMO_PLACES[1].lat,
    lng: GUEST_DEMO_PLACES[1].lng,
  });
  const [deliveryInstructions, setDeliveryInstructions] = useState('');

  // Step 3: Package
  const [packageType, setPackageType] = useState<CourierPackageType>('Small parcel');
  const [packageDesc, setPackageDesc] = useState('');
  const [packageWeight, setPackageWeight] = useState('1.5');
  const [packageSize, setPackageSize] = useState('S');
  const [handlingNotes, setHandlingNotes] = useState('');

  // Step 4: Delivery type & Schedule
  const [deliveryType, setDeliveryType] = useState<CourierDeliveryType>('Standard');
  const [scheduledFor, setScheduledFor] = useState('');

  // Tracking & chat
  const [chatOpen, setChatOpen] = useState(false);
  const [liveEta, setLiveEta] = useState<number | null>(null);
  const [liveDist, setLiveDist] = useState<number | null>(null);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  useEffect(() => clearTimers, []);

  // Sync map markers while composing
  useEffect(() => {
    if (activeCourier) return;
    onMapSync({
      pickup: pickupCoord,
      dropoff: step >= 2 ? recipientCoord : null,
      routePoints: step >= 2 ? interpolateRoute(pickupCoord, recipientCoord, 10) : [],
      driverLocation: null,
    });
  }, [step, pickupCoord, recipientCoord, activeCourier]);

  const stdEst = estimateCourierFareGmd(pickupCoord, recipientCoord, packageType, 'Standard');
  const expEst = estimateCourierFareGmd(pickupCoord, recipientCoord, packageType, 'Express');
  const activeEst = deliveryType === 'Express' ? expEst : stdEst;

  const handleNext = () => {
    setError('');
    if (step === 1) {
      if (!pickupAddress.trim()) {
        setError('Please select or enter a pickup address.');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (recipientName.trim().length < 2) {
        setError('Please enter recipient full name.');
        return;
      }
      if (!isValidPhoneForCountry(DEFAULT_COUNTRY.callingCode, recipientPhone)) {
        setError('Enter a valid 7-digit Gambian recipient phone (e.g. 7012345).');
        return;
      }
      if (!recipientAddress.trim()) {
        setError('Please select or enter recipient address.');
        return;
      }
      setStep(3);
    } else if (step === 3) {
      if (packageDesc.trim().length < 2) {
        setError('Please describe the package contents.');
        return;
      }
      setStep(4);
    } else if (step === 4) {
      setStep(5);
    }
  };

  const handleConfirmCourier = async () => {
    if (!isGuest) {
      if (!token) return;
      try {
        const res = await api('/api/courier', {
          method: 'POST',
          token,
          body: {
            pickup_address: pickupAddress.trim(),
            pickup_lat: pickupCoord.lat,
            pickup_lng: pickupCoord.lng,
            recipient_name: recipientName.trim(),
            recipient_phone: normalizePhoneInput(DEFAULT_COUNTRY.callingCode, recipientPhone),
            recipient_address: recipientAddress.trim(),
            recipient_lat: recipientCoord.lat,
            recipient_lng: recipientCoord.lng,
            delivery_instructions: deliveryInstructions.trim() || undefined,
            package_type: packageType,
            package_description: packageDesc.trim(),
            package_weight_kg: packageWeight.trim() || '1',
            package_size: packageSize,
            handling_notes: handlingNotes.trim() || undefined,
            delivery_type: deliveryType,
            scheduled_for: scheduledFor.trim() || undefined,
          },
        });
        setActiveCourier({
          ...res.delivery,
          job_type: 'courier',
          messages: [],
        });
      } catch (err: any) {
        setError(err.message || 'Could not create courier delivery');
      }
      return;
    }
    clearTimers();
    const jobId = `cour_demo_${Date.now()}`;
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    const job: CourierJob = {
      id: jobId,
      job_type: 'courier',
      status: 'finding_courier',
      pickup_address: pickupAddress.trim(),
      pickup_lat: pickupCoord.lat,
      pickup_lng: pickupCoord.lng,
      recipient_name: recipientName.trim(),
      recipient_phone: normalizePhoneInput(DEFAULT_COUNTRY.callingCode, recipientPhone),
      recipient_address: recipientAddress.trim(),
      recipient_lat: recipientCoord.lat,
      recipient_lng: recipientCoord.lng,
      delivery_instructions: deliveryInstructions.trim() || undefined,
      package_type: packageType,
      package_description: packageDesc.trim(),
      package_weight_kg: packageWeight.trim() || '1',
      package_size: packageSize,
      handling_notes: handlingNotes.trim() || undefined,
      delivery_type: deliveryType,
      distance_km: activeEst.distance_km,
      eta_min: activeEst.eta_min,
      estimated_fare: activeEst.estimated_fare,
      courier_payout: activeEst.courier_payout,
      confirmation_pin: pin,
      pin_verified: false,
      courier: null,
      messages: [],
      created_at: new Date().toISOString(),
    };

    setActiveCourier(job);

    const courierStart: MapCoord = { lat: pickupCoord.lat + 0.01, lng: pickupCoord.lng + 0.008 };
    const approach = interpolateRoute(courierStart, pickupCoord, 6);
    const transit = interpolateRoute(pickupCoord, recipientCoord, 8);

    // 1. Assign courier
    timersRef.current.push(
      setTimeout(() => {
        setActiveCourier((curr) =>
          curr?.id === jobId
            ? {
                ...curr,
                status: 'courier_assigned',
                courier: {
                  full_name: 'Modou K. (Demo)',
                  vehicle_type: 'Motorbike Courier',
                  plate_number: 'BJL 882 M',
                  rating_avg: 4.95,
                },
              }
            : curr
        );
      }, 1200)
    );

    // 2. Heading to pickup
    timersRef.current.push(
      setTimeout(() => {
        setActiveCourier((curr) => (curr?.id === jobId ? { ...curr, status: 'heading_to_pickup' } : curr));
        let idx = 0;
        intervalRef.current = setInterval(() => {
          idx += 1;
          if (idx < approach.length) {
            const pt = approach[idx];
            const heading = calculateBearingDeg(approach[idx - 1], pt);
            const rem = haversineDistanceKm(pt, pickupCoord);
            setLiveDist(rem);
            setLiveEta(estimateDemoEtaMinutes(rem));
            onMapSync({
              pickup: pickupCoord,
              dropoff: recipientCoord,
              routePoints: approach,
              driverLocation: { ...pt, heading, vehicleType: 'bike' },
            });
          } else {
            if (intervalRef.current) clearInterval(intervalRef.current);
            intervalRef.current = null;
            setLiveDist(0);
            setLiveEta(0);
            setActiveCourier((curr) => (curr?.id === jobId ? { ...curr, status: 'arrived_at_pickup' } : curr));

            // 3. Package collected -> In transit
            timersRef.current.push(
              setTimeout(() => {
                setActiveCourier((curr) => (curr?.id === jobId ? { ...curr, status: 'package_collected' } : curr));
              }, 1200)
            );

            timersRef.current.push(
              setTimeout(() => {
                setActiveCourier((curr) => (curr?.id === jobId ? { ...curr, status: 'in_transit' } : curr));
                let tIdx = 0;
                intervalRef.current = setInterval(() => {
                  tIdx += 1;
                  if (tIdx < transit.length) {
                    const pt = transit[tIdx];
                    const heading = calculateBearingDeg(transit[tIdx - 1], pt);
                    const rem = haversineDistanceKm(pt, recipientCoord);
                    setLiveDist(rem);
                    setLiveEta(estimateDemoEtaMinutes(rem));
                    if (tIdx >= transit.length - 2) {
                      setActiveCourier((curr) =>
                        curr?.id === jobId ? { ...curr, status: 'approaching_recipient' } : curr
                      );
                    }
                    onMapSync({
                      pickup: pickupCoord,
                      dropoff: recipientCoord,
                      routePoints: transit,
                      driverLocation: { ...pt, heading, vehicleType: 'bike' },
                    });
                  } else {
                    if (intervalRef.current) clearInterval(intervalRef.current);
                    intervalRef.current = null;
                    setLiveDist(0);
                    setLiveEta(0);
                    setActiveCourier((curr) => {
                      if (curr?.id === jobId) {
                        const done = { ...curr, status: 'delivered' as const, pin_verified: true };
                        recordGuestCourierCompletion(done, 'passenger');
                        return done;
                      }
                      return curr;
                    });
                  }
                }, 750);
              }, 2400)
            );
          }
        }, 700);
      }, 2400)
    );
  };

  const handleCancelCourier = () => {
    confirmAction(
      'Cancel Delivery',
      'Are you sure you want to cancel this courier delivery?',
      async () => {
        clearTimers();
        if (!activeCourier) return;
        if (!isGuest && token) {
          try {
            await api(`/api/courier/${activeCourier.id}/cancel`, { method: 'POST', token });
          } catch {
            // ignore
          }
        }
        setActiveCourier({ ...activeCourier, status: 'cancelled' });
        timersRef.current.push(
          setTimeout(() => {
            setActiveCourier(null);
            setStep(1);
          }, 1000)
        );
      },
      'Cancel Delivery'
    );
  };

  const handleSendChat = async (text: string) => {
    if (!activeCourier) return;
    const msg = {
      id: `cmsg_${Date.now()}`,
      sender_role: 'passenger' as const,
      message: text,
      created_at: new Date().toISOString(),
      status: 'sent' as const,
    };
    setActiveCourier((curr) => (curr ? { ...curr, messages: [...curr.messages, msg] } : curr));
    timersRef.current.push(
      setTimeout(() => {
        const reply = {
          id: `cmsg_r_${Date.now()}`,
          sender_role: 'driver' as const,
          message: 'Copy that! Package is secure and on schedule.',
          created_at: new Date().toISOString(),
          status: 'delivered' as const,
        };
        setActiveCourier((curr) => (curr ? { ...curr, messages: [...curr.messages, reply] } : curr));
      }, 900)
    );
  };

  // ACTIVE COURIER TRACKING VIEW
  if (activeCourier) {
    return (
      <View style={styles.card}>
        {activeCourier.status === 'finding_courier' && (
          <View style={{ alignItems: 'center', paddingVertical: 14 }}>
            <ActivityIndicator size="large" color={COLORS.primary} />
            <Text style={[styles.title, { marginTop: 12 }]}>Finding Courier...</Text>
            <Text style={styles.muted}>
              Matching your {activeCourier.delivery_type} delivery in The Gambia
            </Text>
            <TouchableOpacity style={[styles.dangerOutlineBtn, { marginTop: 14 }]} onPress={handleCancelCourier}>
              <Text style={styles.dangerOutlineText}>Cancel Delivery</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeCourier.status !== 'finding_courier' &&
          activeCourier.status !== 'delivered' &&
          activeCourier.status !== 'cancelled' && (
            <View style={{ gap: 10 }}>
              <View style={styles.rowBetween}>
                <View style={styles.statusBadge}>
                  <Text style={styles.statusBadgeText}>
                    {COURIER_STATUS_LABELS[activeCourier.status]}
                  </Text>
                </View>
                {liveEta !== null && (
                  <View style={styles.etaChip}>
                    <Text style={styles.etaChipText}>
                      {liveEta === 0 ? 'At location' : `${liveEta} min`}
                      {liveDist !== null && liveDist > 0 ? ` • ${liveDist} km` : ''}
                    </Text>
                  </View>
                )}
              </View>

              {activeCourier.courier && (
                <View style={styles.courierRow}>
                  <View style={styles.avatar}>
                    <Ionicons name="bicycle" size={22} color={COLORS.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '800', color: COLORS.text }}>
                      {activeCourier.courier.full_name} • ★ {activeCourier.courier.rating_avg}
                    </Text>
                    <Text style={styles.muted}>
                      {activeCourier.courier.vehicle_type} • {activeCourier.courier.plate_number}
                    </Text>
                  </View>
                </View>
              )}

              {/* Demo Delivery PIN */}
              <View style={styles.pinBox}>
                <View>
                  <Text style={styles.pinLabel}>DELIVERY CONFIRMATION PIN (DEMO)</Text>
                  <Text style={styles.muted}>Share with {activeCourier.recipient_name} for handoff</Text>
                </View>
                <Text style={styles.pinCode}>{activeCourier.confirmation_pin}</Text>
              </View>

              <Text style={styles.muted}>
                {activeCourier.package_type} ({activeCourier.package_weight_kg} kg) → {activeCourier.recipient_address}
              </Text>

              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={() => setChatOpen(true)}>
                  <Ionicons name="chatbubble-ellipses" size={16} color={COLORS.primary} />
                  <Text style={styles.secondaryBtnText}>Chat</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { flex: 1 }]}
                  onPress={async () => {
                    const url = `${API_URL}/api/safety/track/${(activeCourier as any).share_token || activeCourier.id}`;
                    try {
                      await Share.share({
                        message: `Track TunksGo Courier delivery for ${activeCourier.recipient_name}: ${url}`,
                      });
                    } catch {
                      Alert.alert('Tracking Link', url);
                    }
                  }}
                >
                  <Ionicons name="share-social-outline" size={16} color={COLORS.primary} />
                  <Text style={styles.secondaryBtnText}>Share</Text>
                </TouchableOpacity>
                {['courier_assigned', 'heading_to_pickup', 'arrived_at_pickup'].includes(activeCourier.status) && (
                  <TouchableOpacity style={[styles.dangerOutlineBtn, { width: '100%' }]} onPress={handleCancelCourier}>
                    <Text style={styles.dangerOutlineText}>Cancel Delivery</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}

        {activeCourier.status === 'delivered' && (
          <View style={{ alignItems: 'center', gap: 8 }}>
            <View style={styles.checkCircle}>
              <Ionicons name="checkmark" size={28} color="#FFFFFF" />
            </View>
            <Text style={styles.title}>Package Delivered!</Text>
            <Text style={styles.muted}>Demo Receipt • PIN {activeCourier.confirmation_pin} Verified</Text>
            <View style={styles.receiptBox}>
              <Row label="Recipient" value={`${activeCourier.recipient_name} (${activeCourier.recipient_phone})`} />
              <Row label="Package" value={`${activeCourier.package_type} • ${activeCourier.package_description}`} />
              <Row label="Service" value={`${activeCourier.delivery_type} Delivery`} />
              <Row label="Demo Fare" value={formatCurrency(activeCourier.estimated_fare)} bold />
            </View>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                setActiveCourier(null);
                setStep(1);
              }}
            >
              <Text style={styles.primaryBtnText}>Send Another Package</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeCourier.status === 'cancelled' && (
          <View style={{ alignItems: 'center', gap: 10 }}>
            <Text style={styles.title}>Delivery Cancelled</Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={() => setActiveCourier(null)}>
              <Text style={styles.primaryBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        )}

        <RideChatModal
          visible={chatOpen}
          onClose={() => setChatOpen(false)}
          title={activeCourier.courier?.full_name || 'Chat with Courier'}
          subtitle={`Courier • ${activeCourier.package_type}`}
          currentRole="passenger"
          messages={activeCourier.messages}
          onSend={handleSendChat}
        />
      </View>
    );
  }

  // 5-STEP COURIER BOOKING FLOW
  return (
    <View style={styles.card}>
      {/* Stepper Header */}
      <View style={styles.stepperRow}>
        {[1, 2, 3, 4, 5].map((s) => (
          <View key={s} style={[styles.stepDot, step >= s && styles.stepDotActive]}>
            <Text style={[styles.stepDotText, step >= s && { color: '#FFFFFF' }]}>{s}</Text>
          </View>
        ))}
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {step === 1 && (
        <View style={{ gap: 10 }}>
          <Text style={styles.title}>Step 1: Pickup Location</Text>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={async () => {
              const coords = await refreshLocation();
              if (coords) {
                setPickupCoord(coords);
                setPickupAddress(`Current Location (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);
              } else {
                setPickupCoord(DEFAULT_COUNTRY.defaultCenter);
                setPickupAddress('Banjul, The Gambia (Default)');
              }
            }}
          >
            <Ionicons name="locate" size={16} color={COLORS.primary} />
            <Text style={styles.secondaryBtnText}>Use Current Location</Text>
          </TouchableOpacity>
          <TextInput
            style={styles.input}
            value={pickupAddress}
            onChangeText={setPickupAddress}
            placeholder="Enter pickup address in The Gambia"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {GUEST_DEMO_PLACES.map((p) => (
                <TouchableOpacity
                  key={p.id}
                  style={styles.chip}
                  onPress={() => {
                    setPickupAddress(p.address);
                    setPickupCoord({ lat: p.lat, lng: p.lng });
                  }}
                >
                  <Text style={styles.chipText}>{p.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        </View>
      )}

      {step === 2 && (
        <View style={{ gap: 10 }}>
          <Text style={styles.title}>Step 2: Recipient Details</Text>
          <TextInput
            style={styles.input}
            value={recipientName}
            onChangeText={setRecipientName}
            placeholder="Recipient Full Name"
          />
          <View style={styles.phoneRow}>
            <View style={styles.codeBox}>
              <Text style={{ fontWeight: '700', color: COLORS.text }}>
                {DEFAULT_COUNTRY.flag} {DEFAULT_COUNTRY.callingCode}
              </Text>
            </View>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={recipientPhone}
              onChangeText={setRecipientPhone}
              placeholder="7012345"
              keyboardType="phone-pad"
            />
          </View>
          <TextInput
            style={styles.input}
            value={recipientAddress}
            onChangeText={setRecipientAddress}
            placeholder="Recipient Address"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {GUEST_DEMO_PLACES.map((p) => (
                <TouchableOpacity
                  key={p.id}
                  style={styles.chip}
                  onPress={() => {
                    setRecipientAddress(p.address);
                    setRecipientCoord({ lat: p.lat, lng: p.lng });
                  }}
                >
                  <Text style={styles.chipText}>{p.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
          <TextInput
            style={styles.input}
            value={deliveryInstructions}
            onChangeText={setDeliveryInstructions}
            placeholder="Optional delivery instructions (e.g. Call at gate)"
          />
        </View>
      )}

      {step === 3 && (
        <View style={{ gap: 10 }}>
          <Text style={styles.title}>Step 3: Package Details</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {PACKAGE_TYPES.map((pt) => (
              <TouchableOpacity
                key={pt}
                style={[styles.chip, packageType === pt && styles.chipActive]}
                onPress={() => setPackageType(pt)}
              >
                <Text style={[styles.chipText, packageType === pt && { color: '#FFFFFF' }]}>{pt}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            style={styles.input}
            value={packageDesc}
            onChangeText={setPackageDesc}
            placeholder="Package description (e.g. Legal documents, clothing)"
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={packageWeight}
              onChangeText={setPackageWeight}
              placeholder="Weight (kg)"
              keyboardType="numeric"
            />
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={packageSize}
              onChangeText={setPackageSize}
              placeholder="Size (S / M / L)"
            />
          </View>
          <TextInput
            style={styles.input}
            value={handlingNotes}
            onChangeText={setHandlingNotes}
            placeholder="Special handling (e.g. Fragile, keep upright)"
          />
          <View style={styles.safetyBox}>
            <Ionicons name="warning-outline" size={16} color="#92400E" />
            <Text style={styles.safetyText}>
              Safety Notice: Prohibited, hazardous, flammable, or illegal items are strictly not permitted.
            </Text>
          </View>
        </View>
      )}

      {step === 4 && (
        <View style={{ gap: 10 }}>
          <Text style={styles.title}>Step 4: Delivery Type</Text>
          <TouchableOpacity
            style={[styles.tierCard, deliveryType === 'Standard' && styles.tierCardActive]}
            onPress={() => setDeliveryType('Standard')}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: COLORS.text }}>Standard Delivery</Text>
              <Text style={styles.muted}>Est. {stdEst.eta_min} min (Demo) • {stdEst.distance_km} km</Text>
            </View>
            <Text style={styles.price}>{formatCurrency(stdEst.estimated_fare)}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tierCard, deliveryType === 'Express' && styles.tierCardActive]}
            onPress={() => setDeliveryType('Express')}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: COLORS.text }}>Express Priority</Text>
              <Text style={styles.muted}>Est. {expEst.eta_min} min (Demo) • Direct courier</Text>
            </View>
            <Text style={styles.price}>{formatCurrency(expEst.estimated_fare)}</Text>
          </TouchableOpacity>
          <TextInput
            style={styles.input}
            value={scheduledFor}
            onChangeText={setScheduledFor}
            placeholder="Optional: Schedule pickup time (leave blank for Now)"
          />
        </View>
      )}

      {step === 5 && (
        <View style={{ gap: 10 }}>
          <Text style={styles.title}>Step 5: Confirm Demo Delivery</Text>
          <View style={styles.receiptBox}>
            <Row label="Pickup" value={pickupAddress} />
            <Row label="Recipient" value={`${recipientName} (${normalizePhoneInput(DEFAULT_COUNTRY.callingCode, recipientPhone)})`} />
            <Row label="Dropoff" value={recipientAddress} />
            <Row label="Package" value={`${packageType} • ${packageDesc} (${packageWeight} kg, ${packageSize})`} />
            <Row label="Delivery" value={`${deliveryType} (~${activeEst.eta_min} min Demo)`} />
            <Row label="Estimated Fare" value={`${formatCurrency(activeEst.estimated_fare)} (Demo)`} bold />
          </View>
        </View>
      )}

      {/* Navigation Footer */}
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        {step > 1 && (
          <TouchableOpacity
            style={[styles.secondaryBtn, { flex: 1 }]}
            onPress={() => {
              setError('');
              setStep((s) => (s > 1 ? ((s - 1) as any) : s));
            }}
          >
            <Text style={styles.secondaryBtnText}>Back</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={[styles.primaryBtn, { flex: 2 }]}
          onPress={step < 5 ? handleNext : handleConfirmCourier}
        >
          <Text style={styles.primaryBtnText}>
            {step < 5 ? 'Continue' : 'Confirm Courier Request'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={[styles.summaryVal, bold && { color: COLORS.primary, fontWeight: '800' }]} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  stepperRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  stepDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  stepDotActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  stepDotText: { fontSize: 12, fontWeight: '800', color: COLORS.textMuted },
  title: { fontSize: 17, fontWeight: '800', color: COLORS.text },
  muted: { fontSize: 12, color: COLORS.textMuted },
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
  phoneRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  codeBox: {
    backgroundColor: COLORS.lightBg,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chip: {
    backgroundColor: COLORS.lightBg,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  safetyBox: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FEF3C7',
    padding: 10,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  safetyText: { flex: 1, fontSize: 11, color: '#92400E', fontWeight: '600' },
  tierCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  tierCardActive: { borderColor: COLORS.primary, backgroundColor: COLORS.lightBg },
  price: { fontSize: 16, fontWeight: '800', color: COLORS.primary },
  receiptBox: {
    width: '100%',
    backgroundColor: COLORS.lightBg,
    borderRadius: RADIUS.md,
    padding: 12,
    gap: 8,
  },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  summaryVal: { flex: 1, textAlign: 'right', fontSize: 12, fontWeight: '600', color: COLORS.text },
  primaryBtn: {
    width: '100%',
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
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
  dangerOutlineBtn: {
    borderWidth: 1,
    borderColor: COLORS.danger,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  dangerOutlineText: { color: COLORS.danger, fontWeight: '700', fontSize: 13 },
  errorBox: { backgroundColor: '#FEE2E2', padding: 10, borderRadius: RADIUS.sm, marginBottom: 8 },
  errorText: { color: '#991B1B', fontSize: 12, fontWeight: '600' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  statusBadge: { backgroundColor: COLORS.lightBg, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  statusBadgeText: { fontSize: 12, fontWeight: '800', color: COLORS.primary },
  etaChip: { backgroundColor: '#171321', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  etaChipText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  courierRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: COLORS.lightBg, alignItems: 'center', justifyContent: 'center' },
  pinBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.lightBg,
    padding: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  pinLabel: { fontSize: 10, fontWeight: '800', color: COLORS.secondary },
  pinCode: { fontSize: 22, fontWeight: '800', color: COLORS.primary, letterSpacing: 3 },
  checkCircle: { width: 52, height: 52, borderRadius: 26, backgroundColor: COLORS.success, alignItems: 'center', justifyContent: 'center' },
});

