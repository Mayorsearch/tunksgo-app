import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Image,
  Linking,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { useApp } from '../context/AppContext';
import { DriverMarker, MapCoord, RideMap } from '../components/RideMap';
import { RideChatModal } from '../components/RideChatModal';
import { CourierBookingFlow } from '../components/CourierBookingFlow';
import { DraggableBottomSheet } from '../components/DraggableBottomSheet';
import { RouteSearchModal } from '../components/RouteSearchModal';
import { SafetyHubSheet } from '../components/SafetyHubSheet';
import { AccountDrawerModal } from '../components/AccountDrawerModal';
import { api, API_URL, PlaceSuggestion, searchPlaces } from '../services/api';
import { buildGuestEstimates, GUEST_DEMO_PLACES } from '../guest/guestData';
import { DEFAULT_COUNTRY } from '../config/country';
import {
  calculateBearingDeg,
  estimateDemoEtaMinutes,
  haversineDistanceKm,
  interpolateRoute,
} from '../guest/rideSimulation';
import { confirmAction } from '../utils/confirm';

const CAR_ECONOMY = require('../../assets/car_economy.png');
const CAR_COMFORT = require('../../assets/car_comfort.png');

const VEHICLE_META: Record<string, { img: any; seats: number; desc: string; badge?: string }> = {
  Economy: { img: CAR_ECONOMY, seats: 4, desc: 'Everyday rides', badge: 'RECOMMENDED' },
  Comfort: { img: CAR_COMFORT, seats: 4, desc: 'Cars from 2016 & above', badge: 'FASTER' },
  Premium: { img: CAR_COMFORT, seats: 4, desc: 'Executive sedans' },
  XL: { img: CAR_COMFORT, seats: 6, desc: 'Spacious 6-seaters' },
};

interface DriverOffer {
  id: string;
  driverName: string;
  rating: string;
  trips: number;
  car: string;
  plate: string;
  etaMin: number;
  fare: number;
}

export function PassengerHomeScreen() {
  const { width, height: screenHeight } = useWindowDimensions();
  const {
    token,
    isGuest,
    user,
    activeRide,
    activeCourier,
    setActiveRide,
    driverLiveLocation,
    currency,
    currentLocation,
    locationStatus,
    refreshLocation,
    refreshSession,
    recordGuestRideCompletion,
  } = useApp();

  const [serviceType, setServiceType] = useState<'ride' | 'courier'>('ride');
  const effectiveService = activeRide ? 'ride' : activeCourier ? 'courier' : serviceType;

  // Map & Route state
  const [pickupAddress, setPickupAddress] = useState('Banjul Arch 22, Banjul');
  const [pickupCoord, setPickupCoord] = useState<MapCoord | null>(currentLocation || DEFAULT_COUNTRY.defaultCenter);
  const [dropoffQuery, setDropoffQuery] = useState('');
  const [dropoffCoord, setDropoffCoord] = useState<MapCoord | null>(null);
  const [stops, setStops] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [pickTarget, setPickTarget] = useState<'pickup' | 'dropoff' | null>(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [confirmingPickup, setConfirmingPickup] = useState(false);

  // Vehicle tier, fare adjuster & booking options
  const [estimates, setEstimates] = useState<any[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('Economy');
  const [offeredFare, setOfferedFare] = useState<number>(0);
  const [autoAcceptNearest, setAutoAcceptNearest] = useState(true);
  const [riderType, setRiderType] = useState<'Me' | 'Someone else'>('Me');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'wallet' | 'wave' | 'qmoney' | 'afrimoney' | 'card'>('cash');
  const [showPayPicker, setShowPayPicker] = useState(false);
  const [requesting, setRequesting] = useState(false);

  // Matching / Bidding / Active trip state
  const [driverOffers, setDriverOffers] = useState<DriverOffer[]>([]);
  const [pickupNote, setPickupNote] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [savedLocations, setSavedLocations] = useState<any[]>(GUEST_DEMO_PLACES);
  const [rating, setRating] = useState(5);
  const [review, setReview] = useState('');
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [nearbyDrivers, setNearbyDrivers] = useState<DriverMarker[]>([]);

  // Live route & simulated vehicle state
  const [routePoints, setRoutePoints] = useState<MapCoord[]>([]);
  const [simDriverMarker, setSimDriverMarker] = useState<DriverMarker | null>(null);
  const [liveEtaMin, setLiveEtaMin] = useState<number | null>(null);
  const [liveDistKm, setLiveDistKm] = useState<number | null>(null);
  const [courierMapState, setCourierMapState] = useState<{
    pickup: MapCoord | null;
    dropoff: MapCoord | null;
    routePoints: MapCoord[];
    driverLocation: DriverMarker | null;
  }>({ pickup: null, dropoff: null, routePoints: [], driverLocation: null });

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const offerFillAnim = useRef(new Animated.Value(1)).current;

  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  useEffect(() => () => clearTimers(), []);

  // Load saved locations
  useEffect(() => {
    if (isGuest) {
      setSavedLocations(GUEST_DEMO_PLACES);
      return;
    }
    if (!token) return;
    api('/api/passenger/saved-locations', { token })
      .then((r) => {
        if (Array.isArray(r.locations) && r.locations.length > 0) setSavedLocations(r.locations);
      })
      .catch(() => {});
  }, [token, isGuest]);

  // Update pickup coord from real GPS when available
  useEffect(() => {
    if (currentLocation) {
      setPickupCoord(currentLocation);
      if (isGuest) setPickupAddress('Current GPS Location, Banjul');
    }
  }, [currentLocation, isGuest]);

  // Nearby drivers (demo in Guest, bounded 8s foreground poll when authenticated)
  useEffect(() => {
    if (isGuest) {
      const base = currentLocation || DEFAULT_COUNTRY.defaultCenter;
      setNearbyDrivers([
        { id: 'gd_1', lat: base.lat + 0.003, lng: base.lng - 0.0025, heading: 45 },
        { id: 'gd_2', lat: base.lat - 0.0022, lng: base.lng + 0.0032, heading: 210 },
        { id: 'gd_3', lat: base.lat + 0.0014, lng: base.lng + 0.0028, heading: 130 },
      ]);
      return;
    }
    if (!token || activeRide || activeCourier) {
      setNearbyDrivers([]);
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const poll = async () => {
      if (cancelled || inFlight || AppState.currentState !== 'active') return;
      inFlight = true;
      try {
        const res = await api('/api/passenger/nearby-drivers', { token });
        if (!cancelled && Array.isArray(res.drivers)) {
          setNearbyDrivers(
            res.drivers
              .filter((d: any) => d.user_id !== user?.id && typeof d.current_lat === 'number' && typeof d.current_lng === 'number')
              .map((d: any) => ({
                id: String(d.id || d.user_id),
                lat: d.current_lat,
                lng: d.current_lng,
                heading: typeof d.current_heading === 'number' ? d.current_heading : 0,
              }))
          );
        }
      } catch {
        // silent
      } finally {
        inFlight = false;
      }
    };
    poll();
    const id = setInterval(poll, 8000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [isGuest, token, user?.id, currentLocation?.lat, currentLocation?.lng, activeRide, activeCourier]);

  // Searching progress bar animation
  useEffect(() => {
    if (activeRide?.status === 'requested') {
      progressAnim.setValue(0);
      const loop = Animated.loop(
        Animated.timing(progressAnim, { toValue: 1, duration: 2200, useNativeDriver: false })
      );
      loop.start();
      return () => loop.stop();
    }
  }, [activeRide?.status]);

  // Offer card countdown animation
  useEffect(() => {
    if (driverOffers.length > 0) {
      offerFillAnim.setValue(1);
      Animated.timing(offerFillAnim, { toValue: 0, duration: 15000, useNativeDriver: false }).start();
    }
  }, [driverOffers.length]);

  const fetchRoadRoute = async (p: MapCoord, d: MapCoord, fallbackSteps = 16): Promise<MapCoord[]> => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      const url = `https://router.project-osrm.org/route/v1/driving/${p.lng},${p.lat};${d.lng},${d.lat}?overview=full&geometries=geojson`;
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        const coords: Array<[number, number]> | undefined = json?.routes?.[0]?.geometry?.coordinates;
        if (Array.isArray(coords) && coords.length >= 2) {
          const step = Math.max(1, Math.floor(coords.length / 28));
          return coords.filter((_, i) => i % step === 0 || i === coords.length - 1).map(([lng, lat]) => ({ lat, lng }));
        }
      }
    } catch {
      // fallback
    }
    return interpolateRoute(p, d, fallbackSteps);
  };

  const handleSearch = (text: string) => {
    setDropoffQuery(text);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (text.trim().length < 2) {
      setSearching(false);
      setSuggestions([]);
      return;
    }
    if (isGuest) {
      const q = text.trim().toLowerCase();
      setSuggestions(
        GUEST_DEMO_PLACES.filter((p) => p.label.toLowerCase().includes(q) || p.address.toLowerCase().includes(q)).map(
          (p) => ({ place_id: p.id, display_name: p.address, lat: p.lat, lng: p.lng })
        )
      );
      return;
    }
    if (text.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    setSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      const results = await searchPlaces(text);
      setSuggestions(results);
      setSearching(false);
    }, 350);
  };

  const fetchEstimate = async (p: MapCoord, d: MapCoord) => {
    if (isGuest) {
      const list = buildGuestEstimates(p, d);
      setEstimates(list);
      const chosen = list.find((e) => e.category === selectedCategory) || list[0];
      if (chosen) setOfferedFare(Number(chosen.total_fare));
      return;
    }
    if (!token) return;
    try {
      const res = await api('/api/passenger/estimate', {
        method: 'POST',
        token,
        body: { pickup_lat: p.lat, pickup_lng: p.lng, dropoff_lat: d.lat, dropoff_lng: d.lng },
      });
      const list = res.estimates || [];
      setEstimates(list);
      const chosen = list.find((e: any) => e.category === selectedCategory) || list[0];
      if (chosen) setOfferedFare(Number(chosen.total_fare));
    } catch (err: any) {
      Alert.alert('Estimate Error', err.message);
    }
  };

  const selectDestination = (label: string, lat: number, lng: number) => {
    setDropoffQuery(label);
    const d = { lat, lng };
    setDropoffCoord(d);
    setSuggestions([]);
    const p = pickupCoord || currentLocation || DEFAULT_COUNTRY.defaultCenter;
    if (!pickupCoord) setPickupCoord(p);
    setRoutePoints(interpolateRoute(p, d, 14));
    fetchRoadRoute(p, d, 16).then(setRoutePoints);
    fetchEstimate(p, d);
  };

  const handleSelectTier = (category: string, fare: number) => {
    setSelectedCategory(category);
    setOfferedFare(Number(fare));
  };

  const handleMapPick = (coord: MapCoord) => {
    const label = `Pinned (${coord.lat.toFixed(4)}, ${coord.lng.toFixed(4)})`;
    if (pickTarget === 'pickup') {
      setPickupCoord(coord);
      setPickupAddress(label);
      setPickTarget(null);
      if (dropoffCoord) {
        fetchRoadRoute(coord, dropoffCoord, 16).then(setRoutePoints);
        fetchEstimate(coord, dropoffCoord);
      }
    } else if (pickTarget === 'dropoff') {
      setPickTarget(null);
      selectDestination(label, coord.lat, coord.lng);
    }
  };

  const launchGuestRideSimulation = async (baseRide: any, p: MapCoord, d: MapCoord) => {
    const driverStart = { lat: p.lat + 0.009, lng: p.lng - 0.008 };
    const [pickupApproach, tripPath] = await Promise.all([fetchRoadRoute(driverStart, p, 10), fetchRoadRoute(p, d, 14)]);

    const startMoving = (chosenDriver: { name: string; rating: string; car: string; plate: string }) => {
      setDriverOffers([]);
      setRoutePoints(pickupApproach);
      setSimDriverMarker({
        ...pickupApproach[0],
        heading: calculateBearingDeg(pickupApproach[0], pickupApproach[1]),
      });
      const dKm = haversineDistanceKm(pickupApproach[0], p);
      setLiveDistKm(dKm);
      setLiveEtaMin(estimateDemoEtaMinutes(dKm));

      setActiveRide((curr: any) =>
        curr?.id === baseRide.id
          ? {
              ...curr,
              status: 'arriving',
              driver: {
                full_name: chosenDriver.name,
                rating_avg: chosenDriver.rating,
                vehicle_color: 'Silver',
                vehicle_make: chosenDriver.car.split(' ')[0] || 'Toyota',
                vehicle_model: chosenDriver.car.split(' ').slice(1).join(' ') || 'Corolla',
                plate_number: chosenDriver.plate,
              },
            }
          : curr
      );

      let idx = 0;
      intervalRef.current = setInterval(() => {
        idx += 1;
        if (idx < pickupApproach.length) {
          const pt = pickupApproach[idx];
          const heading = calculateBearingDeg(pickupApproach[idx - 1], pt);
          setSimDriverMarker({ ...pt, heading });
          const rem = haversineDistanceKm(pt, p);
          setLiveDistKm(rem);
          setLiveEtaMin(estimateDemoEtaMinutes(rem));
        } else {
          if (intervalRef.current) clearInterval(intervalRef.current);
          intervalRef.current = null;
          setLiveDistKm(0);
          setLiveEtaMin(0);
          setActiveRide((curr: any) => (curr?.id === baseRide.id ? { ...curr, status: 'arrived' } : curr));

          timersRef.current.push(
            setTimeout(() => {
              setRoutePoints(tripPath);
              setActiveRide((curr: any) => (curr?.id === baseRide.id ? { ...curr, status: 'in_progress' } : curr));
              let tIdx = 0;
              intervalRef.current = setInterval(() => {
                tIdx += 1;
                if (tIdx < tripPath.length) {
                  const pt = tripPath[tIdx];
                  setSimDriverMarker({ ...pt, heading: calculateBearingDeg(tripPath[tIdx - 1], pt) });
                  const rem = haversineDistanceKm(pt, d);
                  setLiveDistKm(rem);
                  setLiveEtaMin(estimateDemoEtaMinutes(rem));
                } else {
                  if (intervalRef.current) clearInterval(intervalRef.current);
                  intervalRef.current = null;
                  setSimDriverMarker(null);
                  setLiveDistKm(0);
                  setLiveEtaMin(0);
                  const completed = {
                    ...baseRide,
                    status: 'completed',
                    payment_status: 'paid',
                    driver: {
                      full_name: chosenDriver.name,
                      rating_avg: chosenDriver.rating,
                      vehicle_color: 'Silver',
                      vehicle_make: 'Toyota',
                      vehicle_model: 'Corolla',
                      plate_number: chosenDriver.plate,
                    },
                  };
                  setActiveRide(completed);
                  recordGuestRideCompletion(completed, 'passenger');
                }
              }, 1300);
            }, 1800)
          );
        }
      }, 1150);
    };

    if (!autoAcceptNearest) {
      // Bidding mode: show live incoming driver offer cards
      timersRef.current.push(
        setTimeout(() => {
          setDriverOffers([
            {
              id: 'off_1',
              driverName: 'Lamin S.',
              rating: '4.88',
              trips: 312,
              car: 'Toyota Corolla',
              plate: 'BJL 749 GM',
              etaMin: 4,
              fare: Math.max(50, offeredFare || Number(baseRide.total_fare)),
            },
            {
              id: 'off_2',
              driverName: 'Modou K.',
              rating: '4.74',
              trips: 184,
              car: 'Kia Cerato',
              plate: 'BJL 219 GM',
              etaMin: 6,
              fare: Math.max(50, (offeredFare || Number(baseRide.total_fare)) + 25),
            },
          ]);
        }, 1800)
      );
      (baseRide as any).__startMoving = startMoving;
    } else {
      timersRef.current.push(
        setTimeout(
          () => startMoving({ name: 'Lamin S.', rating: '4.88', car: 'Toyota Corolla', plate: 'BJL 749 GM' }),
          2200
        )
      );
    }
  };

  const handleConfirmOrder = async () => {
    if (!dropoffCoord) return;
    const p = pickupCoord || currentLocation || DEFAULT_COUNTRY.defaultCenter;
    setConfirmingPickup(false);

    if (isGuest) {
      const chosen = estimates.find((e) => e.category === selectedCategory) || estimates[0];
      const finalFare = offeredFare || Number(chosen?.total_fare || 250);
      const baseRide = {
        id: `guest_sim_${Date.now()}`,
        category: selectedCategory,
        status: 'requested',
        pickup_address: pickupAddress,
        pickup_lat: p.lat,
        pickup_lng: p.lng,
        dropoff_address: dropoffQuery,
        dropoff_lat: dropoffCoord.lat,
        dropoff_lng: dropoffCoord.lng,
        distance_km: chosen?.distance_km || 5.2,
        duration_min: chosen?.duration_min || 11,
        total_fare: finalFare,
        driver_payout: Math.round(finalFare * 0.8),
        payment_method: paymentMethod,
        payment_status: 'pending',
        messages: [],
      };
      setActiveRide(baseRide);
      await launchGuestRideSimulation(baseRide, p, dropoffCoord);
      return;
    }

    if (!token) return;
    setRequesting(true);
    try {
      const res = await api('/api/rides/request', {
        method: 'POST',
        token,
        body: {
          pickup_address: pickupAddress,
          pickup_lat: p.lat,
          pickup_lng: p.lng,
          dropoff_address: dropoffQuery,
          dropoff_lat: dropoffCoord.lat,
          dropoff_lng: dropoffCoord.lng,
          category: selectedCategory,
          payment_method: paymentMethod,
          notes: pickupNote || undefined,
        },
      });
      setActiveRide(res.ride);
    } catch (err: any) {
      Alert.alert('Request Error', err.message);
    } finally {
      setRequesting(false);
    }
  };

  const handleCancelRide = async () => {
    if (!activeRide) return;
    if (isGuest) {
      clearTimers();
      setDriverOffers([]);
      setSimDriverMarker(null);
      setLiveEtaMin(null);
      setLiveDistKm(null);
      setActiveRide(null);
      return;
    }
    if (!token) return;
    try {
      await api(`/api/rides/${activeRide.id}/cancel`, { method: 'POST', token });
      setActiveRide(null);
    } catch (err: any) {
      Alert.alert('Cancel Error', err.message);
    }
  };

  const handleTriggerSos = () => {
    confirmAction(
      'Emergency SOS',
      'Call Gambia Police (117) and log your live GPS coordinates?',
      async () => {
        const loc = currentLocation || pickupCoord || DEFAULT_COUNTRY.defaultCenter;
        if (!isGuest && token) {
          api('/api/safety/sos', {
            method: 'POST',
            token,
            body: { user_mode: 'passenger', ride_id: activeRide?.id, lat: loc.lat, lng: loc.lng },
          }).catch(() => {});
        }
        Linking.openURL('tel:117').catch(() => {});
      },
      'Call 117'
    );
  };

  const handleShareTrip = async () => {
    const url = `${API_URL}/api/safety/track/${activeRide?.share_token || activeRide?.id || 'demo'}`;
    try {
      await Share.share({
        message: `Track my TunksGo ride (${activeRide?.pickup_address || pickupAddress} → ${activeRide?.dropoff_address || dropoffQuery}): ${url}`,
      });
    } catch {
      Alert.alert('Share Ride Link', url);
    }
  };

  const handleSendChat = async (text: string) => {
    if (!activeRide) return;
    if (isGuest) {
      setActiveRide((curr: any) =>
        curr
          ? {
              ...curr,
              messages: [
                ...(curr.messages || []),
                { id: `gm_${Date.now()}`, sender_role: 'passenger', message: text, created_at: new Date().toISOString() },
              ],
            }
          : curr
      );
      return;
    }
    if (!token) return;
    const res = await api(`/api/rides/${activeRide.id}/messages`, { method: 'POST', token, body: { message: text } });
    setActiveRide((curr: any) => (curr ? { ...curr, messages: [...(curr.messages || []), res.message] } : curr));
  };

  const handleRateDriver = async () => {
    if (!activeRide) return;
    if (isGuest) {
      Alert.alert('Thank you!', 'Rating recorded.');
      setActiveRide(null);
      setEstimates([]);
      setDropoffCoord(null);
      setDropoffQuery('');
      return;
    }
    if (!token) return;
    setRatingSubmitting(true);
    try {
      await api(`/api/rides/${activeRide.id}/rate`, { method: 'POST', token, body: { rating, review } });
      setActiveRide(null);
      setEstimates([]);
      setDropoffCoord(null);
      setDropoffQuery('');
      refreshSession();
    } catch (err: any) {
      Alert.alert('Rating Error', err.message);
    } finally {
      setRatingSubmitting(false);
    }
  };

  const chosenEstimate = useMemo(
    () => estimates.find((e) => e.category === selectedCategory) || estimates[0] || null,
    [estimates, selectedCategory]
  );

  // Courier sub-flow uses full scroll container cleanly
  if (effectiveService === 'courier') {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.surfaceWarm }}>
        <View style={styles.courierTopBar}>
          <TouchableOpacity style={styles.circleFloatBtn} onPress={() => setServiceType('ride')}>
            <Ionicons name="arrow-back" size={20} color={COLORS.ink} />
          </TouchableOpacity>
          <Text style={styles.courierHeaderTitle}>TunksGo Courier</Text>
          <View style={{ width: 40 }} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          <RideMap
            center={currentLocation || pickupCoord}
            pickup={courierMapState.pickup}
            dropoff={courierMapState.dropoff}
            routePoints={courierMapState.routePoints}
            driverLocation={courierMapState.driverLocation}
            height={260}
            isSimulated={isGuest}
            onRecenterUser={refreshLocation}
          />
          <CourierBookingFlow onMapSync={setCourierMapState} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const isRoutePreview = !activeRide && !confirmingPickup && estimates.length > 0 && Boolean(dropoffCoord);
  const progressWidth = progressAnim.interpolate({ inputRange: [0, 1], outputRange: ['12%', '96%'] });

  return (
    <View style={styles.fullContainer}>
      {/* Full-Screen Vector Map */}
      <RideMap
        fullScreen
        bottomPadding={Math.round(screenHeight * (isRoutePreview ? 0.52 : activeRide ? 0.44 : 0.36))}
        center={currentLocation || pickupCoord}
        pickup={activeRide ? { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng } : pickupCoord}
        dropoff={
          confirmingPickup
            ? null
            : activeRide
            ? { lat: activeRide.dropoff_lat, lng: activeRide.dropoff_lng }
            : dropoffCoord
        }
        routePoints={confirmingPickup ? [] : routePoints}
        driverLocation={
          simDriverMarker ||
          driverLiveLocation ||
          (activeRide?.driver?.current_lat
            ? { lat: activeRide.driver.current_lat, lng: activeRide.driver.current_lng, heading: 0 }
            : null)
        }
        nearbyDrivers={activeRide || isRoutePreview || confirmingPickup ? [] : nearbyDrivers}
        isSimulated={isGuest}
        locationStatus={locationStatus === 'unknown' ? 'idle' : locationStatus}
        onRecenterUser={refreshLocation}
        onMapPick={pickTarget ? handleMapPick : undefined}
        pickHint={pickTarget ? `Tap map to set ${pickTarget}` : undefined}
      />

      {/* Confirm Pickup Fixed Center Teardrop Pin */}
      {confirmingPickup && (
        <View pointerEvents="none" style={styles.centerPinOverlay}>
          <View style={styles.teardropPin}>
            <Text style={styles.teardropEta}>{chosenEstimate?.eta_min || 5} min</Text>
          </View>
          <View style={styles.teardropStem} />
        </View>
      )}

      {/* Top Floating Overlays */}
      <SafeAreaView pointerEvents="box-none" style={styles.topOverlay}>
        {confirmingPickup ? (
          <View style={styles.topBarRow}>
            <TouchableOpacity style={styles.circleFloatBtn} onPress={() => setConfirmingPickup(false)}>
              <Ionicons name="arrow-back" size={20} color={COLORS.ink} />
            </TouchableOpacity>
            <View style={styles.pickupPill}>
              <Text style={styles.pickupPillText} numberOfLines={1}>Confirm pickup spot</Text>
            </View>
            <View style={{ width: 40 }} />
          </View>
        ) : isRoutePreview ? (
          <View style={styles.routeTopPill}>
            <TouchableOpacity
              onPress={() => {
                setEstimates([]);
                setDropoffCoord(null);
                setDropoffQuery('');
                setRoutePoints([]);
              }}
              style={{ padding: 4 }}
            >
              <Ionicons name="close" size={20} color={COLORS.ink} />
            </TouchableOpacity>
            <TouchableOpacity style={{ flex: 1 }} onPress={() => setSearchModalOpen(true)}>
              <Text style={styles.routeTopText} numberOfLines={1}>
                {pickupAddress.split(',')[0]} → {dropoffQuery.split(',')[0]}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setStops((s) => [...s, '']);
                setSearchModalOpen(true);
              }}
              style={{ padding: 4 }}
            >
              <Ionicons name="add" size={20} color={COLORS.ink} />
            </TouchableOpacity>
          </View>
        ) : activeRide ? (
          <View style={styles.topBarRow}>
            <TouchableOpacity style={styles.safetyFloatPill} onPress={() => setSafetyOpen(true)}>
              <Ionicons name="shield-checkmark" size={16} color={COLORS.primary} />
              <Text style={styles.safetyFloatText}>Safety</Text>
            </TouchableOpacity>
            {['accepted', 'arriving', 'arrived'].includes(activeRide.status) && (
              <View style={styles.driverSeesPill}>
                <View style={styles.greenPulseDot} />
                <Text style={styles.driverSeesText}>Driver sees your location</Text>
              </View>
            )}
          </View>
        ) : (
          <View style={styles.topBarRow}>
            <TouchableOpacity style={styles.circleFloatBtn} onPress={() => setDrawerOpen(true)}>
              <Ionicons name="menu" size={20} color={COLORS.ink} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.pickupPill} onPress={() => setSearchModalOpen(true)}>
              <View style={styles.greenPulseDot} />
              <Text style={styles.pickupPillText} numberOfLines={1}>
                Pickup point: {pickupAddress.split(',')[0]} ›
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Endpoint Badges during Route Preview */}
        {isRoutePreview && chosenEstimate && (
          <View style={styles.endpointRow}>
            <View style={styles.endpointBadge}>
              <Text style={styles.endpointBadgeText}>Pickup • {chosenEstimate.eta_min} min</Text>
            </View>
            <View style={[styles.endpointBadge, { backgroundColor: COLORS.ink }]}>
              <Text style={[styles.endpointBadgeText, { color: '#FFFFFF' }]}>
                Dropoff • {chosenEstimate.duration_min} min trip
              </Text>
            </View>
          </View>
        )}
      </SafeAreaView>

      {/* Incoming Driver Offer Cards (Bidding Mode) */}
      {activeRide?.status === 'requested' && driverOffers.length > 0 && (
        <View style={styles.offersOverlay}>
          <ScrollView contentContainerStyle={{ gap: 10 }}>
            {driverOffers.map((off) => (
              <View key={off.id} style={styles.offerCard}>
                <View style={styles.offerTop}>
                  <View style={styles.offerAvatar}>
                    <Text style={styles.offerAvatarText}>{off.driverName.slice(0, 2).toUpperCase()}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={styles.offerDriverName}>{off.driverName}</Text>
                      <Text style={styles.offerRating}>★ {off.rating}</Text>
                      <Text style={styles.offerTrips}>({off.trips} rides)</Text>
                    </View>
                    <Text style={styles.offerCar}>{off.car} • {off.plate}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.offerFare}>
                      {currency.symbol}{off.fare.toLocaleString()}
                    </Text>
                    <Text style={styles.offerEta}>{off.etaMin} min</Text>
                  </View>
                </View>

                <View style={styles.offerActions}>
                  <TouchableOpacity
                    style={styles.declineBtn}
                    onPress={() => setDriverOffers((prev) => prev.filter((o) => o.id !== off.id))}
                  >
                    <Text style={styles.declineBtnText}>Decline</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.acceptOfferBtn}
                    onPress={() => {
                      const starter = (activeRide as any).__startMoving;
                      if (typeof starter === 'function') {
                        starter({ name: off.driverName, rating: off.rating, car: off.car, plate: off.plate });
                      }
                    }}
                  >
                    <Animated.View
                      style={[
                        styles.offerCountdownBg,
                        {
                          width: offerFillAnim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
                        },
                      ]}
                    />
                    <Text style={styles.acceptOfferText}>Accept</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Bottom-right GPS Recenter FAB above sheet (Bolt / inDrive style) */}
      {!activeRide && !isRoutePreview && !confirmingPickup && (
        <TouchableOpacity
          style={[styles.recenterFab, { bottom: Math.round(screenHeight * 0.39) + 12 }]}
          onPress={refreshLocation}
          accessibilityLabel="Recenter GPS"
        >
          <Ionicons name="locate" size={20} color={COLORS.ink} />
        </TouchableOpacity>
      )}

      {/* 1. HOME ENTRY BOTTOM SHEET */}
      {!activeRide && !isRoutePreview && !confirmingPickup && (
        <DraggableBottomSheet snapPoints={[0.39, 0.58]} initialSnapIndex={0}>
          <View style={styles.serviceTabsRow}>
            <TouchableOpacity
              style={[styles.serviceTab, styles.serviceTabActive]}
              onPress={() => setServiceType('ride')}
            >
              <Ionicons name="car-sport" size={20} color={COLORS.primary} />
              <Text style={styles.serviceTabText}>Ride</Text>
              <View style={styles.seatBadge}>
                <Ionicons name="person" size={11} color={COLORS.ink} />
                <Text style={styles.seatBadgeText}>4</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={styles.serviceTab} onPress={() => setServiceType('courier')}>
              <Ionicons name="cube-outline" size={20} color={COLORS.textMuted} />
              <Text style={[styles.serviceTabText, { color: COLORS.textMuted }]}>Couriers</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity style={styles.whereToBar} onPress={() => setSearchModalOpen(true)}>
            <Ionicons name="search" size={20} color={COLORS.ink} />
            <Text style={styles.whereToText}>Where to & for how much?</Text>
            <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
          </TouchableOpacity>

          {/* Clean vertical suggested / saved destination rows under Where to */}
          <ScrollView showsVerticalScrollIndicator={false} style={{ marginTop: 8, flex: 1 }}>
            {savedLocations.slice(0, 4).map((loc, idx) => (
              <TouchableOpacity
                key={loc.id}
                style={[styles.quickDestRow, idx === Math.min(3, savedLocations.length - 1) && { borderBottomWidth: 0 }]}
                onPress={() => selectDestination(loc.address, loc.lat, loc.lng)}
              >
                <View style={styles.quickDestIcon}>
                  <Ionicons
                    name={loc.label === 'Home' ? 'home' : loc.label === 'Work' ? 'briefcase' : 'location'}
                    size={17}
                    color={COLORS.primary}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.quickDestTitle} numberOfLines={1}>{loc.label}</Text>
                  <Text style={styles.quickDestSub} numberOfLines={1}>{loc.address}</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />
              </TouchableOpacity>
            ))}
          </ScrollView>
        </DraggableBottomSheet>
      )}

      {/* 2. ROUTE PREVIEW, VEHICLE TIERS & FARE SELECTION SHEET */}
      {isRoutePreview && (
        <DraggableBottomSheet snapPoints={[0.52, 0.78]} initialSnapIndex={0}>
          <ScrollView showsVerticalScrollIndicator={false} style={{ flex: 1 }}>
            <View style={{ gap: 10 }}>
              {estimates.map((est) => {
                const active = selectedCategory === est.category;
                const meta = VEHICLE_META[est.category] || VEHICLE_META.Economy;
                return (
                  <TouchableOpacity
                    key={est.category}
                    style={[styles.tierCard, active && styles.tierCardActive]}
                    onPress={() => handleSelectTier(est.category, est.total_fare)}
                  >
                    <Image source={meta.img} style={styles.tierImg} resizeMode="contain" />
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={styles.tierName}>{est.category}</Text>
                        <Text style={styles.tierEta}>{est.eta_min} min</Text>
                        <Ionicons name="person" size={12} color={COLORS.textMuted} />
                        <Text style={styles.tierSeats}>{meta.seats}</Text>
                      </View>
                      <Text style={styles.tierSub}>{meta.desc}</Text>
                      {meta.badge && (
                        <View style={[styles.badgePill, meta.badge === 'FASTER' && { backgroundColor: '#EDE7FA' }]}>
                          <Text style={[styles.badgeText, meta.badge === 'FASTER' && { color: COLORS.secondary }]}>
                            {meta.badge}
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.tierFare}>
                      {est.currency_symbol}{Number(est.total_fare).toLocaleString()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Optional Bidding / Fare Adjuster */}
            <View style={styles.fareAdjustBox}>
              <Text style={styles.fareAdjustLabel}>Offer your fare</Text>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => setOfferedFare((f) => Math.max(50, f - 25))}
                >
                  <Ionicons name="remove" size={18} color={COLORS.ink} />
                </TouchableOpacity>
                <Text style={styles.offeredFareText}>
                  {currency.symbol}{Number(offeredFare || chosenEstimate?.total_fare || 0).toLocaleString()}
                </Text>
                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => setOfferedFare((f) => f + 25)}
                >
                  <Ionicons name="add" size={18} color={COLORS.ink} />
                </TouchableOpacity>
              </View>
              <View style={styles.autoAcceptRow}>
                <Text style={styles.autoAcceptText}>
                  Automatically accept the nearest driver for your fare
                </Text>
                <Switch
                  value={autoAcceptNearest}
                  onValueChange={setAutoAcceptNearest}
                  trackColor={{ false: '#D1D5DB', true: COLORS.primary }}
                />
              </View>
            </View>
          </ScrollView>

          {/* Sticky Bottom Footer inside Sheet */}
          <View style={styles.stickyFooter}>
            <View style={styles.footerControls}>
              <TouchableOpacity
                style={styles.footerPill}
                onPress={() => setRiderType((r) => (r === 'Me' ? 'Someone else' : 'Me'))}
              >
                <Ionicons name="person-outline" size={15} color={COLORS.ink} />
                <Text style={styles.footerPillText}>{riderType}</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.footerPill} onPress={() => setShowPayPicker((v) => !v)}>
                <Ionicons name="cash-outline" size={15} color={COLORS.primary} />
                <Text style={styles.footerPillText}>{paymentMethod.toUpperCase()} ⌄</Text>
              </TouchableOpacity>
            </View>

            {showPayPicker && (
              <View style={styles.payStrip}>
                {(['cash', 'wallet', 'wave', 'qmoney', 'afrimoney', 'card'] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.payChip, paymentMethod === m && styles.payChipActive]}
                    onPress={() => {
                      setPaymentMethod(m);
                      setShowPayPicker(false);
                    }}
                  >
                    <Text style={[styles.payChipText, paymentMethod === m && { color: '#FFFFFF' }]}>
                      {m.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <TouchableOpacity style={styles.primaryCta} onPress={() => setConfirmingPickup(true)}>
              <Text style={styles.primaryCtaText}>
                {autoAcceptNearest ? `Select ${selectedCategory}` : 'Find drivers'}
              </Text>
            </TouchableOpacity>
          </View>
        </DraggableBottomSheet>
      )}

      {/* 3. CONFIRM PICKUP SPOT BOTTOM CARD */}
      {confirmingPickup && (
        <DraggableBottomSheet snapPoints={[0.3, 0.42]} initialSnapIndex={0}>
          <Text style={styles.confirmTitle}>Where should we pick you up?</Text>
          <View style={styles.confirmInputBox}>
            <View style={styles.greenPulseDot} />
            <TextInput
              style={styles.confirmInput}
              value={pickupAddress}
              onChangeText={setPickupAddress}
              placeholder="Enter pickup street"
            />
          </View>
          <TouchableOpacity style={styles.primaryCta} onPress={handleConfirmOrder} disabled={requesting}>
            {requesting ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryCtaText}>Confirm order</Text>
            )}
          </TouchableOpacity>
        </DraggableBottomSheet>
      )}

      {/* 4. MATCHING / SEARCHING BOTTOM SHEET */}
      {activeRide?.status === 'requested' && (
        <DraggableBottomSheet snapPoints={[0.38, 0.54]} initialSnapIndex={0}>
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View>
                <Text style={styles.confirmTitle}>
                  {autoAcceptNearest ? 'Looking for a driver' : 'Offering your fare'}
                </Text>
                <Text style={styles.muted}>
                  {currency.symbol}{Number(activeRide.total_fare).toLocaleString()} • {activeRide.category}
                </Text>
              </View>
              <View style={styles.miniAvatars}>
                {['LS', 'MK', 'AJ'].map((init, i) => (
                  <View key={init} style={[styles.miniAvatar, { marginLeft: i === 0 ? 0 : -8 }]}>
                    <Text style={styles.miniAvatarText}>{init}</Text>
                  </View>
                ))}
              </View>
            </View>

            <Text style={styles.viewerText}>3 drivers are viewing your request</Text>
            <View style={styles.progressTrack}>
              <Animated.View style={[styles.progressFill, { width: progressWidth }]} />
            </View>

            <View style={styles.fareBoostRow}>
              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() =>
                  setActiveRide((r: any) => (r ? { ...r, total_fare: Math.max(50, Number(r.total_fare) - 25) } : r))
                }
              >
                <Ionicons name="remove" size={18} color={COLORS.ink} />
              </TouchableOpacity>
              <Text style={styles.boostVal}>
                {currency.symbol}{Number(activeRide.total_fare).toLocaleString()}
              </Text>
              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() =>
                  setActiveRide((r: any) => (r ? { ...r, total_fare: Number(r.total_fare) + 25 } : r))
                }
              >
                <Ionicons name="add" size={18} color={COLORS.ink} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity style={styles.cancelCrimsonBtn} onPress={handleCancelRide}>
              <Text style={styles.cancelCrimsonText}>Cancel request</Text>
            </TouchableOpacity>
          </View>
        </DraggableBottomSheet>
      )}

      {/* 5. ACTIVE RIDE TRACKING SHEET */}
      {activeRide && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(activeRide.status) && (
        <DraggableBottomSheet snapPoints={[0.42, 0.78]} initialSnapIndex={0}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={styles.arrivingHeader}>
              {activeRide.status === 'in_progress'
                ? `Heading to destination${liveEtaMin !== null ? ` • ${liveEtaMin} min` : ''}`
                : activeRide.status === 'arrived'
                ? 'Driver has arrived at pickup'
                : `Driver is arriving in ~${liveEtaMin ?? 5} min`}
            </Text>

            <View style={styles.driverSummaryRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.vehicleModel}>
                  {activeRide.driver?.vehicle_color || 'Silver'} •{' '}
                  {activeRide.driver ? `${activeRide.driver.vehicle_make} ${activeRide.driver.vehicle_model}` : 'Toyota Corolla'}
                </Text>
                <View style={styles.plateBadge}>
                  <Text style={styles.plateText}>{activeRide.driver?.plate_number || 'BJL 749 GM'}</Text>
                </View>
              </View>
              <View style={styles.driverPhotoCluster}>
                <Image source={CAR_COMFORT} style={{ width: 76, height: 44 }} resizeMode="contain" />
                <View style={styles.driverAvatarOverlay}>
                  <Text style={styles.offerAvatarText}>
                    {(activeRide.driver?.full_name || 'TG').slice(0, 2).toUpperCase()}
                  </Text>
                  <View style={styles.ratingMiniBadge}>
                    <Text style={styles.ratingMiniText}>★ {activeRide.driver?.rating_avg || '4.9'}</Text>
                  </View>
                </View>
              </View>
            </View>

            {/* Pickup notes + Call & Safety circular buttons */}
            <View style={styles.notesActionRow}>
              <TextInput
                style={styles.notesInput}
                value={pickupNote}
                onChangeText={setPickupNote}
                placeholder="Any pickup notes for driver?"
                placeholderTextColor={COLORS.textMuted}
              />
              <TouchableOpacity
                style={styles.circleActionBtn}
                onPress={() => {
                  if (activeRide.driver?.phone) Linking.openURL(`tel:${activeRide.driver.phone}`).catch(() => {});
                  else setChatOpen(true);
                }}
              >
                <Ionicons name="call" size={19} color={COLORS.ink} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.circleActionBtn} onPress={() => setChatOpen(true)}>
                <Ionicons name="chatbubble-ellipses" size={19} color={COLORS.ink} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.circleActionBtn} onPress={() => setSafetyOpen(true)}>
                <Ionicons name="shield-checkmark" size={19} color={COLORS.primary} />
              </TouchableOpacity>
            </View>

            {/* Expandable Lower Details */}
            <View style={styles.expandedCard}>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Route</Text>
                <TouchableOpacity onPress={() => setStops((s) => [...s, ''])}>
                  <Text style={styles.editLink}>+ Add stop</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.muted} numberOfLines={1}>From: {activeRide.pickup_address}</Text>
              <Text style={styles.muted} numberOfLines={1}>To: {activeRide.dropoff_address}</Text>

              <View style={[styles.detailRow, { marginTop: 12 }]}>
                <Text style={styles.detailLabel}>Payment ({activeRide.payment_method?.toUpperCase()})</Text>
                <Text style={styles.detailFare}>
                  {currency.symbol}{Number(activeRide.total_fare).toLocaleString()}
                </Text>
              </View>

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
                <TouchableOpacity style={[styles.secondaryAction, { flex: 1 }]} onPress={handleShareTrip}>
                  <Ionicons name="share-social-outline" size={16} color={COLORS.ink} />
                  <Text style={styles.secondaryActionText}>Share ride details</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.emergencySmallBtn} onPress={handleTriggerSos}>
                  <Ionicons name="warning" size={16} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontFamily: FONTS.bold, fontSize: 13 }}>Call 117</Text>
                </TouchableOpacity>
              </View>

              {activeRide.status !== 'in_progress' && (
                <TouchableOpacity style={[styles.cancelCrimsonBtn, { marginTop: 10 }]} onPress={handleCancelRide}>
                  <Text style={styles.cancelCrimsonText}>Cancel ride</Text>
                </TouchableOpacity>
              )}
            </View>
          </ScrollView>
        </DraggableBottomSheet>
      )}

      {/* 6. RIDE COMPLETED SHEET */}
      {activeRide?.status === 'completed' && (
        <DraggableBottomSheet snapPoints={[0.52, 0.68]} initialSnapIndex={0}>
          <ScrollView contentContainerStyle={{ alignItems: 'center', gap: 10, paddingBottom: 16 }}>
            <View style={styles.completedCheck}>
              <Ionicons name="checkmark" size={28} color="#FFFFFF" />
            </View>
            <Text style={styles.confirmTitle}>Ride Completed!</Text>
            <Text style={styles.bigFare}>
              {currency.symbol}{Number(activeRide.total_fare).toLocaleString()}
            </Text>
            <Text style={styles.muted}>
              Paid via {String(activeRide.payment_method || 'cash').toUpperCase()}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginVertical: 4 }}>
              {[1, 2, 3, 4, 5].map((s) => (
                <TouchableOpacity key={s} onPress={() => setRating(s)}>
                  <Ionicons name={s <= rating ? 'star' : 'star-outline'} size={30} color={s <= rating ? '#F59E0B' : COLORS.textMuted} />
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.confirmInputBox}
              placeholder="Optional feedback..."
              value={review}
              onChangeText={setReview}
            />
            <TouchableOpacity style={[styles.primaryCta, { width: '100%' }]} onPress={handleRateDriver} disabled={ratingSubmitting}>
              <Text style={styles.primaryCtaText}>{ratingSubmitting ? 'Submitting...' : 'Done'}</Text>
            </TouchableOpacity>
          </ScrollView>
        </DraggableBottomSheet>
      )}

      {/* Modals & Drawers */}
      <RouteSearchModal
        visible={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
        pickupAddress={pickupAddress}
        onChangePickupAddress={setPickupAddress}
        dropoffQuery={dropoffQuery}
        onChangeDropoffQuery={handleSearch}
        suggestions={suggestions}
        searching={searching}
        savedLocations={savedLocations}
        currentLocation={currentLocation}
        pickupCoord={pickupCoord}
        onUseCurrentLocation={() => {
          refreshLocation().then((c) => {
            if (c) {
              setPickupCoord(c);
              setPickupAddress('Current GPS Location');
            }
          });
        }}
        onPickOnMap={(t) => setPickTarget(t)}
        onSelectDestination={selectDestination}
        onSwapEndpoints={() => {
          if (!dropoffCoord || !pickupCoord) return;
          const oldP = pickupCoord;
          const oldPAddr = pickupAddress;
          setPickupCoord(dropoffCoord);
          setPickupAddress(dropoffQuery);
          selectDestination(oldPAddr, oldP.lat, oldP.lng);
        }}
        stops={stops}
        onAddStop={() => setStops((s) => [...s, ''])}
        onChangeStop={(idx, val) => setStops((s) => s.map((x, i) => (i === idx ? val : x)))}
        onRemoveStop={(idx) => setStops((s) => s.filter((_, i) => i !== idx))}
      />

      <SafetyHubSheet
        visible={safetyOpen}
        onClose={() => setSafetyOpen(false)}
        onShareRide={handleShareTrip}
        onTriggerSos={handleTriggerSos}
        driverName={activeRide?.driver?.full_name}
      />

      <AccountDrawerModal
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onOpenSaved={() => setSearchModalOpen(true)}
        onOpenSafety={() => setSafetyOpen(true)}
      />

      <RideChatModal
        visible={chatOpen}
        onClose={() => setChatOpen(false)}
        title={activeRide?.driver?.full_name || 'Message Driver'}
        subtitle={
          activeRide?.driver
            ? `${activeRide.driver.vehicle_make} ${activeRide.driver.vehicle_model} • ${activeRide.driver.plate_number}`
            : undefined
        }
        currentRole="passenger"
        messages={activeRide?.messages || []}
        onSend={handleSendChat}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fullContainer: { flex: 1, backgroundColor: COLORS.surfaceWarm },
  topOverlay: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 14, paddingTop: 6, gap: 8 },
  topBarRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  circleFloatBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW,
  },
  pickupPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.background,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    ...SHADOW,
  },
  pickupPillText: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.ink, flex: 1 },
  greenPulseDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: COLORS.primary },
  routeTopPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.background,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...SHADOW,
  },
  routeTopText: { fontSize: 14, fontFamily: FONTS.bold, color: COLORS.ink },
  endpointRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  endpointBadge: {
    backgroundColor: COLORS.background,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    ...SHADOW,
  },
  endpointBadgeText: { fontSize: 12, fontFamily: FONTS.bold, color: COLORS.ink },
  safetyFloatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.background,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    ...SHADOW,
  },
  safetyFloatText: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.ink },
  driverSeesPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.background,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    ...SHADOW,
  },
  driverSeesText: { fontSize: 12, fontFamily: FONTS.semiBold, color: COLORS.secondary },
  centerPinOverlay: {
    position: 'absolute',
    top: '36%',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  teardropPin: {
    backgroundColor: COLORS.ink,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    ...SHADOW,
  },
  teardropEta: { color: '#FFFFFF', fontSize: 13, fontFamily: FONTS.extraBold },
  teardropStem: { width: 3, height: 14, backgroundColor: COLORS.ink },
  serviceTabsRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  serviceTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: COLORS.lightBg,
  },
  serviceTabActive: { backgroundColor: '#F2ECFC', borderWidth: 1.5, borderColor: COLORS.primary },
  serviceTabText: { fontSize: 14, fontFamily: FONTS.bold, color: COLORS.ink },
  seatBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: COLORS.background,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
  },
  seatBadgeText: { fontSize: 11, fontFamily: FONTS.bold, color: COLORS.ink },
  whereToBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.lightBg,
    borderRadius: 16,
    paddingHorizontal: 14,
    height: 54,
  },
  whereToText: { flex: 1, fontSize: 16, fontFamily: FONTS.bold, color: COLORS.ink },
  savedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surfaceWarm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  savedChipText: { fontSize: 13, fontFamily: FONTS.semiBold, color: COLORS.ink },
  recenterFab: {
    position: 'absolute',
    right: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW,
  },
  quickDestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  quickDestIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickDestTitle: { fontSize: 14, fontFamily: FONTS.bold, color: COLORS.ink },
  quickDestSub: { fontSize: 12, fontFamily: FONTS.regular, color: COLORS.textMuted, marginTop: 1 },
  tierCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  tierCardActive: { borderWidth: 2, borderColor: COLORS.ink, backgroundColor: COLORS.surfaceWarm },
  tierImg: { width: 68, height: 42 },
  tierName: { fontSize: 15, fontFamily: FONTS.bold, color: COLORS.ink },
  tierEta: { fontSize: 12, fontFamily: FONTS.semiBold, color: COLORS.textMuted },
  tierSeats: { fontSize: 12, fontFamily: FONTS.semiBold, color: COLORS.textMuted },
  tierSub: { fontSize: 12, fontFamily: FONTS.regular, color: COLORS.textMuted, marginTop: 2 },
  badgePill: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.pillBg,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    marginTop: 4,
  },
  badgeText: { fontSize: 10, fontFamily: FONTS.extraBold, color: COLORS.ink, letterSpacing: 0.4 },
  tierFare: { fontSize: 18, fontFamily: FONTS.extraBold, color: COLORS.ink },
  fareAdjustBox: {
    marginTop: 12,
    backgroundColor: COLORS.surfaceWarm,
    borderRadius: 16,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  fareAdjustLabel: { fontSize: 12, fontFamily: FONTS.bold, color: COLORS.textMuted },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepperBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offeredFareText: { fontSize: 22, fontFamily: FONTS.extraBold, color: COLORS.ink },
  autoAcceptRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  autoAcceptText: { flex: 1, fontSize: 12, fontFamily: FONTS.medium, color: COLORS.textMuted },
  stickyFooter: {
    paddingTop: 10,
    paddingBottom: 14,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.background,
    gap: 8,
  },
  footerControls: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  footerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.pillBg,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
  },
  footerPillText: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.ink },
  payStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  payChip: {
    backgroundColor: COLORS.lightBg,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  payChipActive: { backgroundColor: COLORS.ink },
  payChipText: { fontSize: 11, fontFamily: FONTS.bold, color: COLORS.ink },
  primaryCta: {
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryCtaText: { color: '#FFFFFF', fontSize: 16, fontFamily: FONTS.bold },
  confirmTitle: { fontSize: 20, fontFamily: FONTS.extraBold, color: COLORS.ink },
  confirmInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.lightBg,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 48,
    marginVertical: 10,
    width: '100%',
  },
  confirmInput: { flex: 1, fontSize: 15, fontFamily: FONTS.medium, color: COLORS.ink },
  muted: { fontSize: 13, fontFamily: FONTS.regular, color: COLORS.textMuted },
  miniAvatars: { flexDirection: 'row', alignItems: 'center' },
  miniAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.ink,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniAvatarText: { color: '#FFFFFF', fontSize: 10, fontFamily: FONTS.bold },
  viewerText: { fontSize: 13, fontFamily: FONTS.semiBold, color: COLORS.secondary },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: COLORS.lightBg, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: COLORS.primary, borderRadius: 3 },
  fareBoostRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 },
  boostVal: { fontSize: 20, fontFamily: FONTS.extraBold, color: COLORS.ink },
  cancelCrimsonBtn: {
    height: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: COLORS.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelCrimsonText: { color: COLORS.danger, fontSize: 15, fontFamily: FONTS.bold },
  offersOverlay: {
    position: 'absolute',
    top: 84,
    left: 14,
    right: 14,
    maxHeight: 280,
  },
  offerCard: {
    backgroundColor: COLORS.background,
    borderRadius: 18,
    padding: 14,
    gap: 12,
    ...SHADOW,
  },
  offerTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  offerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offerAvatarText: { color: '#FFFFFF', fontSize: 14, fontFamily: FONTS.bold },
  offerDriverName: { fontSize: 15, fontFamily: FONTS.bold, color: COLORS.ink },
  offerRating: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.primary },
  offerTrips: { fontSize: 12, fontFamily: FONTS.regular, color: COLORS.textMuted },
  offerCar: { fontSize: 12, fontFamily: FONTS.medium, color: COLORS.textMuted, marginTop: 2 },
  offerFare: { fontSize: 20, fontFamily: FONTS.extraBold, color: COLORS.ink },
  offerEta: { fontSize: 12, fontFamily: FONTS.semiBold, color: COLORS.secondary },
  offerActions: { flexDirection: 'row', gap: 10 },
  declineBtn: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineBtnText: { fontSize: 14, fontFamily: FONTS.bold, color: COLORS.ink },
  acceptOfferBtn: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.secondary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  offerCountdownBg: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: COLORS.primary,
  },
  acceptOfferText: { fontSize: 14, fontFamily: FONTS.bold, color: '#FFFFFF', zIndex: 1 },
  arrivingHeader: { fontSize: 20, fontFamily: FONTS.extraBold, color: COLORS.ink, marginBottom: 10 },
  driverSummaryRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  vehicleModel: { fontSize: 14, fontFamily: FONTS.semiBold, color: COLORS.textMuted },
  plateBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1.5,
    borderColor: COLORS.ink,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 6,
    backgroundColor: COLORS.surfaceWarm,
  },
  plateText: { fontSize: 14, fontFamily: FONTS.extraBold, color: COLORS.ink, letterSpacing: 0.6 },
  driverPhotoCluster: { flexDirection: 'row', alignItems: 'center' },
  driverAvatarOverlay: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: COLORS.ink,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -16,
  },
  ratingMiniBadge: {
    position: 'absolute',
    bottom: -6,
    backgroundColor: COLORS.background,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  ratingMiniText: { fontSize: 10, fontFamily: FONTS.bold, color: COLORS.ink },
  notesActionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  notesInput: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.lightBg,
    paddingHorizontal: 14,
    fontSize: 13,
    fontFamily: FONTS.medium,
    color: COLORS.ink,
  },
  circleActionBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandedCard: {
    backgroundColor: COLORS.surfaceWarm,
    borderRadius: 16,
    padding: 14,
    gap: 4,
    marginBottom: 18,
  },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  detailLabel: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.ink },
  editLink: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.primary },
  detailFare: { fontSize: 16, fontFamily: FONTS.extraBold, color: COLORS.ink },
  secondaryAction: {
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryActionText: { fontSize: 13, fontFamily: FONTS.bold, color: COLORS.ink },
  emergencySmallBtn: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    backgroundColor: COLORS.danger,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  completedCheck: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigFare: { fontSize: 28, fontFamily: FONTS.extraBold, color: COLORS.ink },
  courierTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  courierHeaderTitle: { fontSize: 17, fontFamily: FONTS.extraBold, color: COLORS.ink },
});
