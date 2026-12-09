import { DEFAULT_COUNTRY } from '../config/country';
import { CourierDeliveryType, CourierJob, CourierPackageType } from '../types/courier';

export const GUEST_DEMO_PLACES = [
  {
    id: 'gp_1',
    label: 'Banjul (Arch 22)',
    address: 'Independence Dr, Arch 22, Banjul, The Gambia',
    lat: 13.4549,
    lng: -16.579,
  },
  {
    id: 'gp_2',
    label: 'Serrekunda',
    address: 'Westfield Junction, Serrekunda, The Gambia',
    lat: 13.4383,
    lng: -16.6781,
  },
  {
    id: 'gp_3',
    label: 'Kololi / Senegambia',
    address: 'Senegambia Strip, Kololi, The Gambia',
    lat: 13.4437,
    lng: -16.7224,
  },
  {
    id: 'gp_4',
    label: 'Brikama',
    address: 'Brikama Central Market, Brikama, The Gambia',
    lat: 13.2714,
    lng: -16.6494,
  },
  {
    id: 'gp_5',
    label: 'Banjul Airport',
    address: 'Banjul International Airport, Yundum, The Gambia',
    lat: 13.338,
    lng: -16.6522,
  },
  {
    id: 'gp_6',
    label: 'Farafenni',
    address: 'Farafenni Town Center, North Bank, The Gambia',
    lat: 13.5667,
    lng: -15.6,
  },
];

export const GUEST_PASSENGER_USER = {
  id: 'guest_passenger',
  full_name: 'Guest Passenger',
  email: 'guest.passenger@tunksgo.gm',
  phone: '+2207000100 (Demo)',
  active_mode: 'passenger' as const,
  passenger_wallet_balance: 1500, // Demo GMD balance
  rating_avg: 4.9,
  rating_count: 14,
};

export const GUEST_DRIVER_USER = {
  id: 'guest_driver',
  full_name: 'Guest Driver',
  email: 'guest.driver@tunksgo.gm',
  phone: '+2207000200 (Demo)',
  active_mode: 'driver' as const,
  passenger_wallet_balance: 1500, // Demo GMD balance
  rating_avg: 4.92,
  rating_count: 128,
};

export const GUEST_DRIVER_PROFILE = {
  id: 'guest_drv_profile',
  user_id: 'guest_driver',
  verification_status: 'approved',
  is_online: 0,
  vehicle_make: 'Toyota',
  vehicle_model: 'Corolla',
  vehicle_year: 2022,
  vehicle_color: 'Pearl White',
  plate_number: 'BJL 4021 G',
  vehicle_category: 'Economy' as const,
  license_number: 'GM-DEMO-2026',
  driver_wallet_balance: 3450, // Demo GMD balance
  total_earnings: 18900, // Demo GMD earnings
  completed_trips: 42,
  rating_avg: 4.92,
  rating_count: 128,
  bank_name: 'Trust Bank Gambia (Demo)',
  account_number: '0000000000',
  account_name: 'Guest Driver',
};

export const GUEST_DRIVER_STATS = {
  today_earnings: 1250,
  today_trips: 4,
  week_earnings: 6850,
  week_trips: 18,
  month_earnings: 18900,
  month_trips: 42,
};

export const GUEST_DAILY_SERIES = [
  { day: '2026-11-30', earnings: 850, trips: 3 },
  { day: '2026-12-01', earnings: 1100, trips: 4 },
  { day: '2026-12-02', earnings: 950, trips: 3 },
  { day: '2026-12-03', earnings: 1200, trips: 4 },
  { day: '2026-12-04', earnings: 1500, trips: 5 },
  { day: '2026-12-05', earnings: 1250, trips: 4 },
];

export const GUEST_SAMPLE_PASSENGER_HISTORY = [
  {
    id: 'guest_ride_h1',
    category: 'Economy',
    status: 'completed',
    pickup_address: 'Arch 22, Banjul, The Gambia',
    dropoff_address: 'Westfield Junction, Serrekunda',
    distance_km: 11.4,
    duration_min: 22,
    total_fare: 390,
    driver_payout: 312,
  },
  {
    id: 'guest_ride_h2',
    category: 'Comfort',
    status: 'completed',
    pickup_address: 'Senegambia Strip, Kololi',
    dropoff_address: 'Banjul International Airport, Yundum',
    distance_km: 15.8,
    duration_min: 28,
    total_fare: 640,
    driver_payout: 512,
  },
];

export const GUEST_SAMPLE_DRIVER_REQUESTS = [
  {
    id: 'guest_req_1',
    category: 'Economy',
    status: 'requested',
    pickup_address: 'Arch 22, Banjul, The Gambia',
    pickup_lat: 13.4549,
    pickup_lng: -16.579,
    dropoff_address: 'Westfield Junction, Serrekunda',
    dropoff_lat: 13.4383,
    dropoff_lng: -16.6781,
    distance_km: 10.9,
    duration_min: 21,
    total_fare: 375,
    driver_payout: 300,
    payment_method: 'wallet',
    passenger: { full_name: 'Fatou J. (Demo)', rating_avg: 4.9 },
    messages: [],
  },
  {
    id: 'guest_req_2',
    category: 'Economy',
    status: 'requested',
    pickup_address: 'Senegambia Strip, Kololi',
    pickup_lat: 13.4437,
    pickup_lng: -16.7224,
    dropoff_address: 'Brikama Central Market, Brikama',
    dropoff_lat: 13.2714,
    dropoff_lng: -16.6494,
    distance_km: 20.6,
    duration_min: 34,
    total_fare: 650,
    driver_payout: 520,
    payment_method: 'cash',
    passenger: { full_name: 'Lamin S. (Demo)', rating_avg: 4.8 },
    messages: [],
  },
];

export function buildGuestEstimates(
  pickup: { lat: number; lng: number },
  dropoff: { lat: number; lng: number }
) {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(dropoff.lat - pickup.lat);
  const dLng = toRad(dropoff.lng - pickup.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(pickup.lat)) * Math.cos(toRad(dropoff.lat)) * Math.sin(dLng / 2) ** 2;
  const distanceKm = Math.max(1.0, Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2)));
  const durationMin = Math.max(5, Math.round((distanceKm / 28) * 60 + 3));

  // Demo GMD fare tiers for The Gambia
  const tiers = [
    { category: 'Economy', base: 75, perKm: 25, perMin: 5, eta: 3 },
    { category: 'Comfort', base: 110, perKm: 35, perMin: 7, eta: 4 },
    { category: 'Premium', base: 160, perKm: 48, perMin: 10, eta: 5 },
    { category: 'XL', base: 190, perKm: 55, perMin: 12, eta: 6 },
  ];

  return tiers.map((t) => {
    const totalFare = Math.round(t.base + distanceKm * t.perKm + durationMin * t.perMin);
    return {
      category: t.category,
      currency_symbol: DEFAULT_COUNTRY.currencySymbol,
      distance_km: distanceKm,
      duration_min: durationMin,
      total_fare: totalFare,
      driver_payout: Math.round(totalFare * 0.8),
      eta_min: t.eta,
      available_drivers: 4,
    };
  });
}

export const GUEST_SAMPLE_COURIER_HISTORY: CourierJob[] = [
  {
    id: 'guest_cour_h1',
    job_type: 'courier',
    status: 'delivered',
    pickup_address: 'Independence Dr, Arch 22, Banjul, The Gambia',
    pickup_lat: 13.4549,
    pickup_lng: -16.579,
    recipient_name: 'Mariama Ceesay',
    recipient_phone: '+2207451122',
    recipient_address: 'Westfield Junction, Serrekunda, The Gambia',
    recipient_lat: 13.4383,
    recipient_lng: -16.6781,
    package_type: 'Documents',
    package_description: 'Signed contract envelope',
    package_weight_kg: '0.5',
    package_size: 'S',
    delivery_type: 'Express',
    distance_km: 11.4,
    eta_min: 22,
    estimated_fare: 280,
    courier_payout: 224,
    confirmation_pin: '4829',
    pin_verified: true,
    courier: {
      full_name: 'Modou K. (Demo)',
      vehicle_type: 'Motorbike Courier',
      plate_number: 'BJL 882 M',
      rating_avg: 4.95,
    },
    messages: [
      {
        id: 'cm_h1',
        sender_role: 'driver',
        message: 'Package handed over to Mariama with PIN confirmed.',
        created_at: new Date(Date.now() - 86400000).toISOString(),
        status: 'delivered',
      },
    ],
    created_at: new Date(Date.now() - 86400000).toISOString(),
  },
];

export const GUEST_SAMPLE_COURIER_REQUESTS: CourierJob[] = [
  {
    id: 'guest_cour_req_1',
    job_type: 'courier',
    status: 'finding_courier',
    pickup_address: 'Senegambia Strip, Kololi, The Gambia',
    pickup_lat: 13.4437,
    pickup_lng: -16.7224,
    recipient_name: 'Ousman Touray',
    recipient_phone: '+2207883344',
    recipient_address: 'Westfield Junction, Serrekunda, The Gambia',
    recipient_lat: 13.4383,
    recipient_lng: -16.6781,
    delivery_instructions: 'Call recipient at gate',
    package_type: 'Small parcel',
    package_description: 'Electronics accessory box',
    package_weight_kg: '1.5',
    package_size: 'S',
    handling_notes: 'Keep dry',
    delivery_type: 'Express',
    distance_km: 5.2,
    eta_min: 18,
    estimated_fare: 245,
    courier_payout: 196,
    confirmation_pin: '7391',
    courier: null,
    messages: [],
    created_at: new Date().toISOString(),
  },
];

export function estimateCourierFareGmd(
  pickup: { lat: number; lng: number },
  dropoff: { lat: number; lng: number },
  packageType: CourierPackageType,
  deliveryType: CourierDeliveryType
) {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(dropoff.lat - pickup.lat);
  const dLng = toRad(dropoff.lng - pickup.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(pickup.lat)) * Math.cos(toRad(dropoff.lat)) * Math.sin(dLng / 2) ** 2;
  const distanceKm = Math.max(1.0, Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2)));

  const pkgMultipliers: Record<CourierPackageType, number> = {
    Documents: 1.0,
    'Small parcel': 1.15,
    'Medium parcel': 1.4,
    'Large parcel': 1.75,
    Other: 1.3,
  };

  const base = deliveryType === 'Express' ? 120 : 80;
  const perKm = deliveryType === 'Express' ? 28 : 20;
  const raw = (base + distanceKm * perKm) * pkgMultipliers[packageType];
  const estimatedFare = Math.round(raw);
  const courierPayout = Math.round(estimatedFare * 0.8);
  const etaMin =
    deliveryType === 'Express'
      ? Math.max(15, Math.round((distanceKm / 30) * 60 + 8))
      : Math.max(30, Math.round((distanceKm / 22) * 60 + 18));

  return {
    distance_km: distanceKm,
    eta_min: etaMin,
    estimated_fare: estimatedFare,
    courier_payout: courierPayout,
  };
}
