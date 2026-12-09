export type CourierPackageType =
  | 'Documents'
  | 'Small parcel'
  | 'Medium parcel'
  | 'Large parcel'
  | 'Other';

export type CourierDeliveryType = 'Standard' | 'Express';

export type CourierStatus =
  | 'finding_courier'
  | 'courier_assigned'
  | 'heading_to_pickup'
  | 'arrived_at_pickup'
  | 'package_collected'
  | 'in_transit'
  | 'approaching_recipient'
  | 'delivered'
  | 'cancelled';

export interface CourierMessage {
  id: string;
  sender_role: 'passenger' | 'driver';
  message: string;
  created_at: string;
  status?: 'sent' | 'delivered';
}

export interface CourierJob {
  id: string;
  job_type: 'courier';
  status: CourierStatus;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  recipient_name: string;
  recipient_phone: string;
  recipient_address: string;
  recipient_lat: number;
  recipient_lng: number;
  delivery_instructions?: string;
  package_type: CourierPackageType;
  package_description: string;
  package_weight_kg: string;
  package_size: string;
  handling_notes?: string;
  delivery_type: CourierDeliveryType;
  distance_km: number;
  eta_min: number;
  estimated_fare: number;
  courier_payout: number;
  confirmation_pin: string;
  pin_verified?: boolean;
  courier?: {
    full_name: string;
    vehicle_type: string;
    plate_number: string;
    rating_avg: number;
  } | null;
  messages: CourierMessage[];
  created_at: string;
}

export const COURIER_STATUS_LABELS: Record<CourierStatus, string> = {
  finding_courier: 'Finding courier...',
  courier_assigned: 'Courier assigned',
  heading_to_pickup: 'Courier heading to pickup',
  arrived_at_pickup: 'Courier arrived at pickup',
  package_collected: 'Package collected',
  in_transit: 'Package in transit',
  approaching_recipient: 'Courier approaching recipient',
  delivered: 'Package delivered',
  cancelled: 'Delivery cancelled',
};

