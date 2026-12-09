export interface RealtimePollResponse {
  server_time: string;
  ride: {
    id: string;
    status: string;
    driver_id?: string | null;
    accepted_at?: string | null;
    arrived_at?: string | null;
    started_at?: string | null;
    completed_at?: string | null;
    cancelled_at?: string | null;
  } | null;
  driver_location: {
    driver_id: string | null;
    lat: number;
    lng: number;
    heading?: number;
    accuracy?: number;
    timestamp: string | null;
  } | null;
  messages: Array<{
    id: string;
    ride_id: string;
    sender_id: string;
    sender_role?: string;
    message?: string;
    text?: string;
    created_at: string;
  }>;
  courier: {
    id: string;
    status: string;
    courier_id?: string | null;
    eta_min?: number;
    courier_lat?: number | null;
    courier_lng?: number | null;
  } | null;
}

export interface RealtimePollerOptions {
  baseIntervalMs?: number;
  maxBackoffMs?: number;
  fetcher: (path: string) => Promise<RealtimePollResponse>;
  onUpdate: (data: RealtimePollResponse) => void;
  onConnectionChange?: (connected: boolean) => void;
}

/**
 * Bounded, incremental real-time poller for Cloudflare Worker `/api/realtime/poll`.
 * - Prevents overlapping in-flight requests.
 * - Tracks `since` timestamp so only new chat messages are fetched.
 * - Uses exponential backoff on network errors and resets on recovery.
 */
export class RealtimePoller {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private stopped = true;
  private since: string | null = null;
  private failureCount = 0;
  private readonly baseIntervalMs: number;
  private readonly maxBackoffMs: number;
  private readonly fetcher: (path: string) => Promise<RealtimePollResponse>;
  private readonly onUpdate: (data: RealtimePollResponse) => void;
  private readonly onConnectionChange?: (connected: boolean) => void;
  private rideId: string | null = null;
  private courierId: string | null = null;

  constructor(options: RealtimePollerOptions) {
    this.baseIntervalMs = Math.max(3000, options.baseIntervalMs ?? 5000);
    this.maxBackoffMs = Math.max(this.baseIntervalMs, options.maxBackoffMs ?? 30000);
    this.fetcher = options.fetcher;
    this.onUpdate = options.onUpdate;
    this.onConnectionChange = options.onConnectionChange;
  }

  start(params: { rideId?: string | null; courierId?: string | null; initialSince?: string | null }) {
    this.rideId = params.rideId || null;
    this.courierId = params.courierId || null;
    if (params.initialSince) this.since = params.initialSince;
    if (!this.rideId && !this.courierId) {
      this.stop();
      return;
    }
    this.stopped = false;
    this.failureCount = 0;
    this.scheduleNext(0);
  }

  stop() {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async pollOnce(): Promise<void> {
    if (this.stopped || this.inFlight || (!this.rideId && !this.courierId)) return;
    this.inFlight = true;
    try {
      const qs = new URLSearchParams();
      if (this.rideId) qs.set('ride_id', this.rideId);
      if (this.courierId) qs.set('courier_id', this.courierId);
      if (this.since) qs.set('since', this.since);

      const data = await this.fetcher(`/api/realtime/poll?${qs.toString()}`);
      this.failureCount = 0;
      this.onConnectionChange?.(true);

      if (data.messages && data.messages.length > 0) {
        const lastMsg = data.messages[data.messages.length - 1];
        if (lastMsg?.created_at) this.since = lastMsg.created_at;
      } else if (data.server_time && !this.since) {
        this.since = data.server_time;
      }

      this.onUpdate(data);
    } catch {
      this.failureCount += 1;
      this.onConnectionChange?.(false);
    } finally {
      this.inFlight = false;
      if (!this.stopped) {
        const delay =
          this.failureCount === 0
            ? this.baseIntervalMs
            : Math.min(this.maxBackoffMs, this.baseIntervalMs * Math.pow(2, this.failureCount));
        this.scheduleNext(delay);
      }
    }
  }

  private scheduleNext(delayMs: number) {
    if (this.timer) clearTimeout(this.timer);
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.pollOnce();
    }, delayMs);
  }
}

