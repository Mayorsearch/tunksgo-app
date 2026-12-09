import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS, SHADOW } from '../theme';
import { DEFAULT_COUNTRY } from '../config/country';
import { MAP_STYLE_URL } from '../config/maps';
import { computeBearingDeg, isLocationStale } from '../services/vehicleInterpolation';

export interface MapCoord {
  lat: number;
  lng: number;
}

export interface DriverMarker extends MapCoord {
  id?: string;
  heading?: number;
  accuracy?: number;
  timestamp?: string | number | null;
  vehicleType?: 'car' | 'bike';
}

const CAR_TOP_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="6" y="2.5" width="12" height="19" rx="4.5" fill="#FFFFFF" stroke="#171321" stroke-width="1.2"/><rect x="7.8" y="6.2" width="8.4" height="4.2" rx="1.5" fill="#171321"/><rect x="8.2" y="14.5" width="7.6" height="3" rx="1.2" fill="#171321" opacity="0.85"/><rect x="7" y="2.2" width="2.8" height="1.4" rx="0.7" fill="#FDE047"/><rect x="14.2" y="2.2" width="2.8" height="1.4" rx="0.7" fill="#FDE047"/></svg>`;
const BIKE_TOP_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="10.6" y="2" width="2.8" height="4.8" rx="1.2" fill="#171321"/><path d="M6.5 7.5H17.5" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/><rect x="9.2" y="7.5" width="5.6" height="8.5" rx="2.6" fill="#FFFFFF" stroke="#171321" stroke-width="1.1"/><rect x="9.8" y="13.5" width="4.4" height="4.2" rx="1" fill="#16A36A"/><rect x="10.6" y="18.2" width="2.8" height="3.8" rx="1.2" fill="#171321"/></svg>`;

interface RideMapProps {
  center?: MapCoord | null;
  pickup?: MapCoord | null;
  dropoff?: MapCoord | null;
  routePoints?: MapCoord[];
  driverLocation?: DriverMarker | null;
  nearbyDrivers?: DriverMarker[];
  height?: number;
  fullScreen?: boolean;
  bottomPadding?: number;
  isSimulated?: boolean;
  locationStatus?: 'idle' | 'granted' | 'denied' | 'unavailable';
  networkError?: string | null;
  onRecenterUser?: () => void;
  onMapPick?: (coord: MapCoord) => void;
  pickHint?: string;
}

const MAPLIBRE_CSS_URL = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css';
const MAPLIBRE_JS_URL = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';

export function isValidCoord<T extends MapCoord>(c?: T | null): c is T {
  return Boolean(
    c &&
      typeof c.lat === 'number' &&
      typeof c.lng === 'number' &&
      Number.isFinite(c.lat) &&
      Number.isFinite(c.lng) &&
      c.lat >= -90 &&
      c.lat <= 90 &&
      c.lng >= -180 &&
      c.lng <= 180
  );
}

/**
 * Returns true if `coords` has <= 2 points or all intermediate points lie along a straight line
 * between start and end (so straight-line interpolation is never rendered as a solid road route).
 */
function isStraightConnector(coords: Array<[number, number]>): boolean {
  if (coords.length <= 2) return true;
  const [x1, y1] = coords[0];
  const [x2, y2] = coords[coords.length - 1];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return true;
  for (let i = 1; i < coords.length - 1; i++) {
    const [px, py] = coords[i];
    const cross = Math.abs((px - x1) * dy - (py - y1) * dx) / Math.sqrt(lenSq);
    if (cross > 0.00015) return false; // > ~15m off straight line -> genuine road geometry
  }
  return true;
}

let mapLibreLoaderPromise: Promise<any> | null = null;

function ensureMapLibreWeb(): Promise<any> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('No browser DOM'));
  }
  const win = window as any;
  if (win.maplibregl) return Promise.resolve(win.maplibregl);
  if (mapLibreLoaderPromise) return mapLibreLoaderPromise;

  mapLibreLoaderPromise = new Promise((resolve, reject) => {
    if (!document.getElementById('tunksgo-maplibre-css')) {
      const link = document.createElement('link');
      link.id = 'tunksgo-maplibre-css';
      link.rel = 'stylesheet';
      link.href = MAPLIBRE_CSS_URL;
      document.head.appendChild(link);
    }
    if (!document.getElementById('tunksgo-maplibre-marker-css')) {
      const style = document.createElement('style');
      style.id = 'tunksgo-maplibre-marker-css';
      style.textContent = `
        .tg-user-dot { width: 16px; height: 16px; border-radius: 50%; background: #6926D9; border: 3px solid #FFFFFF; box-shadow: 0 0 0 8px rgba(105,38,217,0.22), 0 2px 6px rgba(20,23,26,0.3); }
        .tg-pickup-dot { width: 18px; height: 18px; border-radius: 50%; background: #6926D9; border: 3px solid #FFFFFF; box-shadow: 0 0 0 8px rgba(105,38,217,0.22), 0 2px 6px rgba(20,23,26,0.3); }
        .tg-dropoff-pin { width: 18px; height: 18px; border-radius: 9px 9px 2px 9px; transform: rotate(45deg); background: #14171A; border: 2.5px solid #FFFFFF; box-shadow: 0 2px 8px rgba(20,23,26,0.4); }
        .tg-nearby-car { width: 24px; height: 24px; border-radius: 12px; background: #FFFFFF; border: 2px solid #6926D9; display: flex; align-items: center; justify-content: center; box-shadow: 0 1px 4px rgba(0,0,0,0.25); font-size: 12px; }
        .tg-driver-car { width: 38px; height: 38px; border-radius: 19px; background: #6926D9; border: 2.5px solid #FFFFFF; display: flex; align-items: center; justify-content: center; box-shadow: 0 3px 10px rgba(20,23,26,0.35); }
        .tg-driver-arrow { width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; transform-origin: center center; transition: transform 0.25s linear; }
        .maplibregl-ctrl-attrib { font-size: 10px !important; background: rgba(255,255,255,0.88) !important; }
      `;
      document.head.appendChild(style);
    }

    const existing = document.getElementById('tunksgo-maplibre-js') as HTMLScriptElement | null;
    if (existing) {
      if (win.maplibregl) {
        resolve(win.maplibregl);
      } else {
        existing.addEventListener('load', () => resolve(win.maplibregl));
        existing.addEventListener('error', () => reject(new Error('Failed to load MapLibre GL JS')));
      }
      return;
    }

    const script = document.createElement('script');
    script.id = 'tunksgo-maplibre-js';
    script.src = MAPLIBRE_JS_URL;
    script.async = true;
    script.onload = () => {
      if (win.maplibregl) resolve(win.maplibregl);
      else reject(new Error('MapLibre GL JS loaded without global'));
    };
    script.onerror = () => {
      mapLibreLoaderPromise = null;
      reject(new Error('Failed to load MapLibre GL JS'));
    };
    document.head.appendChild(script);
  });

  return mapLibreLoaderPromise;
}

export const RideMap = React.memo(function RideMap({
  center,
  pickup,
  dropoff,
  routePoints = [],
  driverLocation,
  nearbyDrivers = [],
  height = 320,
  fullScreen = false,
  bottomPadding = 44,
  isSimulated = false,
  locationStatus,
  networkError,
  onRecenterUser,
  onMapPick,
  pickHint,
}: RideMapProps) {
  const webContainerRef = useRef<HTMLDivElement | null>(null);
  const webMapRef = useRef<any>(null);
  const webStateRef = useRef<{
    userMarker: any;
    pickupMarker: any;
    dropoffMarker: any;
    driverMarker: any;
    driverArrowEl: HTMLDivElement | null;
    nearbyMarkers: Map<string, any>;
    prevDriverPos: MapCoord | null;
    animFrameId: number | null;
    lastBoundsKey: string;
    lastEndpointsKey: string;
    lastCenterKey: string;
    userInteracting: boolean;
  }>({
    userMarker: null,
    pickupMarker: null,
    dropoffMarker: null,
    driverMarker: null,
    driverArrowEl: null,
    nearbyMarkers: new Map(),
    prevDriverPos: null,
    animFrameId: null,
    lastBoundsKey: '',
    lastEndpointsKey: '',
    lastCenterKey: '',
    userInteracting: false,
  });

  const webViewRef = useRef<WebView | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [tileErrorMessage, setTileErrorMessage] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [staleTick, setStaleTick] = useState(0);

  const safeCenter = isValidCoord(center) ? center : null;
  const safePickup = isValidCoord(pickup) ? pickup : null;
  const safeDropoff = isValidCoord(dropoff) ? dropoff : null;
  const safeDriver = isValidCoord(driverLocation) ? driverLocation : null;
  const safeRoutePoints = useMemo(() => routePoints.filter(isValidCoord), [routePoints]);
  const safeNearbyDrivers = useMemo(() => nearbyDrivers.filter(isValidCoord), [nearbyDrivers]);

  const initialLat = useRef(
    safeCenter?.lat ?? safePickup?.lat ?? DEFAULT_COUNTRY.defaultCenter.lat
  ).current;
  const initialLng = useRef(
    safeCenter?.lng ?? safePickup?.lng ?? DEFAULT_COUNTRY.defaultCenter.lng
  ).current;

  const onMapPickRef = useRef(onMapPick);
  onMapPickRef.current = onMapPick;

  useEffect(() => {
    if (!safeDriver?.timestamp) return;
    const timer = setInterval(() => setStaleTick((t) => t + 1), 10_000);
    return () => clearInterval(timer);
  }, [safeDriver?.timestamp]);

  // Direct DOM MapLibre GL JS sync on Web (avoids opaque about:srcdoc origin Web Worker hang)
  const syncWebMap = useCallback(() => {
    const map = webMapRef.current;
    const maplibregl = typeof window !== 'undefined' ? (window as any).maplibregl : null;
    if (!map || !maplibregl) return;

    const st = webStateRef.current;
    const upsert = (existing: any, coord: MapCoord | null, cls: string) => {
      if (!coord) {
        if (existing) existing.remove();
        return null;
      }
      if (!existing) {
        const el = document.createElement('div');
        el.className = cls;
        return new maplibregl.Marker({ element: el }).setLngLat([coord.lng, coord.lat]).addTo(map);
      }
      existing.setLngLat([coord.lng, coord.lat]);
      return existing;
    };

    st.userMarker = upsert(st.userMarker, safeCenter, 'tg-user-dot');
    st.pickupMarker = upsert(st.pickupMarker, safePickup, 'tg-pickup-dot');
    st.dropoffMarker = upsert(st.dropoffMarker, safeDropoff, 'tg-dropoff-pin');

    const nextNearbyIds = new Set<string>();
    safeNearbyDrivers.forEach((d, idx) => {
      const key = d.id || `nearby_${idx}`;
      nextNearbyIds.add(key);
      const existing = st.nearbyMarkers.get(key);
      if (existing) {
        existing.setLngLat([d.lng, d.lat]);
      } else {
        const el = document.createElement('div');
        el.className = 'tg-nearby-car';
        el.textContent = '🚗';
        st.nearbyMarkers.set(
          key,
          new maplibregl.Marker({ element: el }).setLngLat([d.lng, d.lat]).addTo(map)
        );
      }
    });
    for (const [key, marker] of st.nearbyMarkers.entries()) {
      if (!nextNearbyIds.has(key)) {
        marker.remove();
        st.nearbyMarkers.delete(key);
      }
    }

    // Driver vehicle marker & smooth GPS interpolation
    if (!safeDriver) {
      if (st.animFrameId !== null) {
        cancelAnimationFrame(st.animFrameId);
        st.animFrameId = null;
      }
      if (st.driverMarker) {
        st.driverMarker.remove();
        st.driverMarker = null;
      }
      st.prevDriverPos = null;
    } else if (!st.driverMarker) {
      const wrap = document.createElement('div');
      wrap.className = 'tg-driver-car';
      const arrow = document.createElement('div');
      arrow.className = 'tg-driver-arrow';
      arrow.innerHTML = safeDriver.vehicleType === 'bike' ? BIKE_TOP_SVG : CAR_TOP_SVG;
      wrap.dataset.vtype = safeDriver.vehicleType || 'car';
      wrap.appendChild(arrow);
      st.driverArrowEl = arrow;
      st.driverMarker = new maplibregl.Marker({ element: wrap })
        .setLngLat([safeDriver.lng, safeDriver.lat])
        .addTo(map);
      st.prevDriverPos = { lat: safeDriver.lat, lng: safeDriver.lng };
      if (typeof safeDriver.heading === 'number' && Number.isFinite(safeDriver.heading)) {
        arrow.style.transform = `rotate(${Math.round(safeDriver.heading)}deg)`;
      }
    } else {
      const nextVType = safeDriver.vehicleType || 'car';
      if (st.driverArrowEl && st.driverMarker.getElement().dataset.vtype !== nextVType) {
        st.driverMarker.getElement().dataset.vtype = nextVType;
        st.driverArrowEl.innerHTML = nextVType === 'bike' ? BIKE_TOP_SVG : CAR_TOP_SVG;
      }
      const from = st.prevDriverPos || { lat: safeDriver.lat, lng: safeDriver.lng };
      const moved =
        Math.abs(from.lat - safeDriver.lat) > 1e-6 || Math.abs(from.lng - safeDriver.lng) > 1e-6;
      const targetHeading =
        typeof safeDriver.heading === 'number' && Number.isFinite(safeDriver.heading)
          ? safeDriver.heading
          : moved
          ? computeBearingDeg(from, safeDriver)
          : null;

      if (targetHeading !== null && st.driverArrowEl) {
        st.driverArrowEl.style.transform = `rotate(${Math.round(targetHeading)}deg)`;
      }

      if (moved) {
        if (st.animFrameId !== null) cancelAnimationFrame(st.animFrameId);
        const start = performance.now();
        const duration = 850;
        const target = { lat: safeDriver.lat, lng: safeDriver.lng };
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          const eased = t * (2 - t);
          const curLat = from.lat + (target.lat - from.lat) * eased;
          const curLng = from.lng + (target.lng - from.lng) * eased;
          if (st.driverMarker) st.driverMarker.setLngLat([curLng, curLat]);
          st.prevDriverPos = { lat: curLat, lng: curLng };
          if (t < 1) {
            st.animFrameId = requestAnimationFrame(step);
          } else {
            st.prevDriverPos = target;
            st.animFrameId = null;
          }
        };
        st.animFrameId = requestAnimationFrame(step);
      }
    }

    // Route geometry (solid only for genuine road geometry; dashed for straight-line endpoints)
    let lineCoords: Array<[number, number]> = [];
    if (safeRoutePoints.length >= 2) {
      lineCoords = safeRoutePoints.map((p) => [p.lng, p.lat]);
    } else if (safePickup && safeDropoff) {
      lineCoords = [
        [safePickup.lng, safePickup.lat],
        [safeDropoff.lng, safeDropoff.lat],
      ];
    }
    const dashed = isStraightConnector(lineCoords);

    const routeSolidSrc = map.getSource('route-solid-src');
    const routeDashedSrc = map.getSource('route-dashed-src');
    const emptyFeature = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [] },
    };
    const activeFeature = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: lineCoords },
    };
    if (routeSolidSrc && routeDashedSrc) {
      routeSolidSrc.setData(dashed ? emptyFeature : activeFeature);
      routeDashedSrc.setData(dashed ? activeFeature : emptyFeature);
    }

    if (safePickup && safeDropoff) {
      const endKey = `${safePickup.lat.toFixed(4)},${safePickup.lng.toFixed(4)}>${safeDropoff.lat.toFixed(4)},${safeDropoff.lng.toFixed(4)}`;
      if (endKey !== st.lastEndpointsKey) {
        st.lastEndpointsKey = endKey;
        st.userInteracting = false;
      }
      if (st.userInteracting) return;

      const pts: Array<[number, number]> =
        lineCoords.length >= 2
          ? [...lineCoords]
          : [
              [safePickup.lng, safePickup.lat],
              [safeDropoff.lng, safeDropoff.lat],
            ];
      if (safeDriver) pts.push([safeDriver.lng, safeDriver.lat]);
      const boundsKey = `${endKey}:${pts.length}:${safeDriver ? `${safeDriver.lat.toFixed(4)},${safeDriver.lng.toFixed(4)}` : ''}`;
      if (boundsKey !== st.lastBoundsKey) {
        st.lastBoundsKey = boundsKey;
        const b = new maplibregl.LngLatBounds(pts[0], pts[0]);
        pts.forEach((pt) => b.extend(pt));
        map.fitBounds(b, {
          padding: { top: 68, left: 44, right: 44, bottom: bottomPadding },
          maxZoom: 16.5,
          duration: 500,
        });
      }
    } else {
      st.lastBoundsKey = '';
      st.lastEndpointsKey = '';
      if (st.userInteracting) return;
      const focus = safeDriver || safeCenter || safePickup || DEFAULT_COUNTRY.defaultCenter;
      const cKey = `${focus.lat.toFixed(4)},${focus.lng.toFixed(4)}`;
      if (cKey !== st.lastCenterKey) {
        st.lastCenterKey = cKey;
        map.easeTo({ center: [focus.lng, focus.lat], zoom: 15, pitch: 28, duration: 450 });
      }
    }
  }, [safeCenter, safePickup, safeDropoff, safeRoutePoints, safeDriver, safeNearbyDrivers]);

  const syncWebMapRef = useRef(syncWebMap);
  syncWebMapRef.current = syncWebMap;
  const mapReadyRef = useRef(false);
  mapReadyRef.current = mapReady;

  // Mount MapLibre GL JS directly in DOM on Web
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let mapInstance: any = null;

    ensureMapLibreWeb()
      .then((maplibregl) => {
        if (cancelled || !webContainerRef.current) return;
        const container = webContainerRef.current;
        const map = new maplibregl.Map({
          container,
          style: MAP_STYLE_URL,
          center: [initialLng, initialLat],
          zoom: 15,
          pitch: 30,
          bearing: 0,
          minZoom: 4,
          maxZoom: 19,
          attributionControl: true,
        });
        mapInstance = map;
        webMapRef.current = map;

        const st = webStateRef.current;
        st.lastBoundsKey = '';
        st.lastCenterKey = `${initialLat.toFixed(4)},${initialLng.toFixed(4)}`;
        st.userInteracting = false;

        map.on('dragstart', () => {
          st.userInteracting = true;
        });
        map.on('zoomstart', (e: any) => {
          if (e && e.originalEvent) st.userInteracting = true;
        });
        map.on('click', (e: any) => {
          if (e?.lngLat) {
            onMapPickRef.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
          }
        });
        map.on('load', () => {
          if (cancelled) return;
          try {
            map.resize();
          } catch {}
          if (!map.getSource('route-solid-src')) {
            const emptyGeo = {
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: [] },
            };
            map.addSource('route-solid-src', { type: 'geojson', data: emptyGeo });
            map.addSource('route-dashed-src', { type: 'geojson', data: emptyGeo });
            map.addLayer({
              id: 'route-line-solid',
              type: 'line',
              source: 'route-solid-src',
              paint: { 'line-color': '#6926D9', 'line-width': 4.5, 'line-opacity': 0.95 },
            });
            map.addLayer({
              id: 'route-line-dashed',
              type: 'line',
              source: 'route-dashed-src',
              paint: {
                'line-color': '#6926D9',
                'line-width': 3.5,
                'line-opacity': 0.85,
                'line-dasharray': [2, 2],
              },
            });
          }
          setTileError(false);
          setTileErrorMessage(null);
          setMapReady(true);
        });
        map.on('error', (e: any) => {
          if (!cancelled && !map.isStyleLoaded()) {
            setTileError(true);
            setTileErrorMessage(e?.error?.message || null);
          }
        });

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            try {
              map.resize();
              if (mapReadyRef.current && !st.userInteracting) {
                st.lastBoundsKey = '';
                syncWebMapRef.current();
              }
            } catch {}
          });
          resizeObserver.observe(container);
        }
      })
      .catch(() => {
        if (!cancelled) setTileError(true);
      });

    return () => {
      cancelled = true;
      const st = webStateRef.current;
      if (st.animFrameId !== null) {
        cancelAnimationFrame(st.animFrameId);
        st.animFrameId = null;
      }
      if (resizeObserver) resizeObserver.disconnect();
      if (mapInstance) {
        try {
          mapInstance.remove();
        } catch {}
      }
      webMapRef.current = null;
      st.userMarker = null;
      st.pickupMarker = null;
      st.dropoffMarker = null;
      st.driverMarker = null;
      st.driverArrowEl = null;
      st.nearbyMarkers.clear();
      st.prevDriverPos = null;
      setMapReady(false);
    };
  }, [initialLat, initialLng, retryKey]);

  // Sync updates on Web & Native
  useEffect(() => {
    if (!mapReady) return;
    if (Platform.OS === 'web') {
      syncWebMap();
    } else {
      webViewRef.current?.postMessage(
        JSON.stringify({
          type: 'sync',
          center: safeCenter,
          pickup: safePickup,
          dropoff: safeDropoff,
          routePoints: safeRoutePoints,
          driverLocation: safeDriver,
          nearbyDrivers: safeNearbyDrivers,
        })
      );
    }
  }, [
    mapReady,
    syncWebMap,
    safeCenter,
    safePickup,
    safeDropoff,
    safeRoutePoints,
    safeDriver,
    safeNearbyDrivers,
  ]);

  // Native WebView HTML (uses baseUrl: 'https://tunksgo.app' so origin is HTTPS, never opaque null)
  const nativeHtml = useMemo(() => {
    if (Platform.OS === 'web') return '';
    const escapedStyleUrl = JSON.stringify(MAP_STYLE_URL);
    const defaultLat = DEFAULT_COUNTRY.defaultCenter.lat;
    const defaultLng = DEFAULT_COUNTRY.defaultCenter.lng;
    return `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="${MAPLIBRE_CSS_URL}" />
  <script src="${MAPLIBRE_JS_URL}" onerror="window.__mlLoadFailed=true"></script>
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #EDE7F6; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    #map { position: absolute; top: 0; right: 0; bottom: 0; left: 0; width: 100%; height: 100%; }
    .user-dot { width: 16px; height: 16px; border-radius: 50%; background: #6926D9; border: 3px solid #FFFFFF; box-shadow: 0 0 0 8px rgba(105,38,217,0.22), 0 2px 6px rgba(20,23,26,0.3); }
    .pickup-dot { width: 18px; height: 18px; border-radius: 50%; background: #6926D9; border: 3px solid #FFFFFF; box-shadow: 0 0 0 8px rgba(105,38,217,0.22), 0 2px 6px rgba(20,23,26,0.3); }
    .dropoff-pin { width: 18px; height: 18px; border-radius: 9px 9px 2px 9px; transform: rotate(45deg); background: #14171A; border: 2.5px solid #FFFFFF; box-shadow: 0 2px 8px rgba(20,23,26,0.4); }
    .nearby-car { width: 24px; height: 24px; border-radius: 12px; background: #FFFFFF; border: 2px solid #6926D9; display: flex; align-items: center; justify-content: center; box-shadow: 0 1px 4px rgba(0,0,0,0.25); font-size: 12px; }
    .driver-car { width: 38px; height: 38px; border-radius: 19px; background: #6926D9; border: 2.5px solid #FFFFFF; display: flex; align-items: center; justify-content: center; box-shadow: 0 3px 10px rgba(20,23,26,0.35); }
    .driver-arrow { width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; transform-origin: center center; transition: transform 0.25s linear; }
    .maplibregl-ctrl-attrib { font-size: 10px !important; background: rgba(255,255,255,0.88) !important; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    function sendToRN(obj) {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      }
    }
    function isCoord(c) {
      return c && typeof c.lat === 'number' && typeof c.lng === 'number' &&
        isFinite(c.lat) && isFinite(c.lng) &&
        c.lat >= -90 && c.lat <= 90 && c.lng >= -180 && c.lng <= 180;
    }
    function isStraight(coords) {
      if (coords.length <= 2) return true;
      var x1 = coords[0][0], y1 = coords[0][1];
      var x2 = coords[coords.length - 1][0], y2 = coords[coords.length - 1][1];
      var dx = x2 - x1, dy = y2 - y1;
      var lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-12) return true;
      for (var i = 1; i < coords.length - 1; i++) {
        var cross = Math.abs((coords[i][0] - x1) * dy - (coords[i][1] - y1) * dx) / Math.sqrt(lenSq);
        if (cross > 0.00015) return false;
      }
      return true;
    }

    (function initNativeMap() {
    if (window.__mlLoadFailed || typeof maplibregl === 'undefined') {
      sendToRN({ type: 'tileError', message: 'Map library unavailable — check internet connection' });
      return;
    }
    var probeCanvas = document.createElement('canvas');
    if (!probeCanvas.getContext('webgl2') && !probeCanvas.getContext('webgl')) {
      sendToRN({ type: 'tileError', message: 'WebGL is unavailable in Android System WebView' });
      return;
    }

    var map = new maplibregl.Map({
      container: 'map',
      style: ${escapedStyleUrl},
      center: [${initialLng}, ${initialLat}],
      zoom: 15,
      pitch: 30,
      bearing: 0,
      minZoom: 4,
      maxZoom: 19,
      attributionControl: true
    });

    var userMarker = null, pickupMarker = null, dropoffMarker = null, driverMarker = null, driverArrowEl = null;
    var nearbyMarkers = {}, prevDriverPos = null, animFrameId = null;
    var lastBoundsKey = '', lastEndpointsKey = '', lastCenterKey = '', userInteracting = false, isLoaded = false, lastPayload = null;
    var ro = null;

    map.on('dragstart', function() { userInteracting = true; });
    map.on('zoomstart', function(e) { if (e && e.originalEvent) userInteracting = true; });

    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(function() {
        try {
          map.resize();
          if (isLoaded && !userInteracting && lastPayload) {
            lastBoundsKey = '';
            syncState(lastPayload);
          }
        } catch (e) {}
      });
      ro.observe(document.getElementById('map'));
    }
    window.addEventListener('resize', function() { try { map.resize(); } catch (e) {} });

    function computeBearing(lat1, lng1, lat2, lng2) {
      var toRad = function(d) { return d * Math.PI / 180; };
      var toDeg = function(r) { return r * 180 / Math.PI; };
      var p1 = toRad(lat1), p2 = toRad(lat2), dl = toRad(lng2 - lng1);
      var y = Math.sin(dl) * Math.cos(p2);
      var x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
      return (toDeg(Math.atan2(y, x)) + 360) % 360;
    }

    function upsertMarker(existing, coord, className) {
      if (!isCoord(coord)) { if (existing) existing.remove(); return null; }
      if (!existing) {
        var el = document.createElement('div');
        el.className = className;
        return new maplibregl.Marker({ element: el }).setLngLat([coord.lng, coord.lat]).addTo(map);
      }
      existing.setLngLat([coord.lng, coord.lat]);
      return existing;
    }

    function animateDriverMarker(next) {
      if (!isCoord(next)) {
        if (animFrameId) cancelAnimationFrame(animFrameId);
        if (driverMarker) { driverMarker.remove(); driverMarker = null; }
        prevDriverPos = null;
        return;
      }
      if (!driverMarker) {
        var wrap = document.createElement('div');
        wrap.className = 'driver-car';
        driverArrowEl = document.createElement('div');
        driverArrowEl.className = 'driver-arrow';
        driverArrowEl.innerHTML = next.vehicleType === 'bike' ? ${JSON.stringify(BIKE_TOP_SVG)} : ${JSON.stringify(CAR_TOP_SVG)};
        wrap.dataset.vtype = next.vehicleType || 'car';
        wrap.appendChild(driverArrowEl);
        driverMarker = new maplibregl.Marker({ element: wrap }).setLngLat([next.lng, next.lat]).addTo(map);
        prevDriverPos = { lat: next.lat, lng: next.lng };
        if (typeof next.heading === 'number' && driverArrowEl) {
          driverArrowEl.style.transform = 'rotate(' + Math.round(next.heading) + 'deg)';
        }
        return;
      }
      var vType = next.vehicleType || 'car';
      if (driverArrowEl && driverMarker.getElement().dataset.vtype !== vType) {
        driverMarker.getElement().dataset.vtype = vType;
        driverArrowEl.innerHTML = vType === 'bike' ? ${JSON.stringify(BIKE_TOP_SVG)} : ${JSON.stringify(CAR_TOP_SVG)};
      }
      var from = prevDriverPos || { lat: next.lat, lng: next.lng };
      var moved = Math.abs(from.lat - next.lat) > 1e-6 || Math.abs(from.lng - next.lng) > 1e-6;
      var targetHeading = typeof next.heading === 'number'
        ? next.heading
        : (moved ? computeBearing(from.lat, from.lng, next.lat, next.lng) : null);
      if (targetHeading !== null && driverArrowEl) {
        driverArrowEl.style.transform = 'rotate(' + Math.round(targetHeading) + 'deg)';
      }
      if (!moved) return;
      if (animFrameId) cancelAnimationFrame(animFrameId);
      var start = performance.now(), duration = 850;
      function step(now) {
        var t = Math.min(1, (now - start) / duration);
        var eased = t * (2 - t);
        var curLat = from.lat + (next.lat - from.lat) * eased;
        var curLng = from.lng + (next.lng - from.lng) * eased;
        if (driverMarker) driverMarker.setLngLat([curLng, curLat]);
        prevDriverPos = { lat: curLat, lng: curLng };
        if (t < 1) animFrameId = requestAnimationFrame(step);
        else { prevDriverPos = { lat: next.lat, lng: next.lng }; animFrameId = null; }
      }
      animFrameId = requestAnimationFrame(step);
    }

    function syncState(payload) {
      lastPayload = payload;
      userMarker = upsertMarker(userMarker, payload.center, 'user-dot');
      pickupMarker = upsertMarker(pickupMarker, payload.pickup, 'pickup-dot');
      dropoffMarker = upsertMarker(dropoffMarker, payload.dropoff, 'dropoff-pin');

      var seen = {};
      (payload.nearbyDrivers || []).forEach(function(d, idx) {
        if (!isCoord(d)) return;
        var k = d.id || ('nearby_' + idx);
        seen[k] = true;
        if (nearbyMarkers[k]) {
          nearbyMarkers[k].setLngLat([d.lng, d.lat]);
        } else {
          var el = document.createElement('div');
          el.className = 'nearby-car';
          el.textContent = '🚗';
          nearbyMarkers[k] = new maplibregl.Marker({ element: el }).setLngLat([d.lng, d.lat]).addTo(map);
        }
      });
      Object.keys(nearbyMarkers).forEach(function(k) {
        if (!seen[k]) {
          nearbyMarkers[k].remove();
          delete nearbyMarkers[k];
        }
      });

      animateDriverMarker(payload.driverLocation);

      var lineCoords = [];
      if (payload.routePoints && payload.routePoints.length >= 2) {
        lineCoords = payload.routePoints.filter(isCoord).map(function(p) { return [p.lng, p.lat]; });
      } else if (isCoord(payload.pickup) && isCoord(payload.dropoff)) {
        lineCoords = [[payload.pickup.lng, payload.pickup.lat], [payload.dropoff.lng, payload.dropoff.lat]];
      }
      var isDashed = isStraight(lineCoords);

      var emptyF = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } };
      var activeF = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: lineCoords } };
      var solidSrc = map.getSource('route-solid-src');
      var dashedSrc = map.getSource('route-dashed-src');
      if (solidSrc && dashedSrc) {
        solidSrc.setData(isDashed ? emptyF : activeF);
        dashedSrc.setData(isDashed ? activeF : emptyF);
      }

      if (isCoord(payload.pickup) && isCoord(payload.dropoff)) {
        var endKey = payload.pickup.lat.toFixed(4) + ',' + payload.pickup.lng.toFixed(4) + '>' + payload.dropoff.lat.toFixed(4) + ',' + payload.dropoff.lng.toFixed(4);
        if (endKey !== lastEndpointsKey) {
          lastEndpointsKey = endKey;
          userInteracting = false;
        }
        if (userInteracting) return;
        var pts = lineCoords.length >= 2
          ? lineCoords.slice()
          : [[payload.pickup.lng, payload.pickup.lat], [payload.dropoff.lng, payload.dropoff.lat]];
        if (isCoord(payload.driverLocation)) pts.push([payload.driverLocation.lng, payload.driverLocation.lat]);
        var boundsKey = endKey + ':' + pts.length + ':' + (isCoord(payload.driverLocation) ? payload.driverLocation.lat.toFixed(4) + ',' + payload.driverLocation.lng.toFixed(4) : '');
        if (boundsKey !== lastBoundsKey) {
          lastBoundsKey = boundsKey;
          var b = new maplibregl.LngLatBounds(pts[0], pts[0]);
          pts.forEach(function(pt) { b.extend(pt); });
          map.fitBounds(b, {
          padding: { top: 68, left: 44, right: 44, bottom: bottomPadding },
          maxZoom: 16.5,
          duration: 500,
        });
        }
      } else {
        lastBoundsKey = '';
        lastEndpointsKey = '';
        if (userInteracting) return;
        var focus = isCoord(payload.driverLocation) ? payload.driverLocation
          : isCoord(payload.center) ? payload.center
          : isCoord(payload.pickup) ? payload.pickup
          : { lat: ${defaultLat}, lng: ${defaultLng} };
        var cKey = focus.lat.toFixed(4) + ',' + focus.lng.toFixed(4);
        if (cKey !== lastCenterKey) {
          lastCenterKey = cKey;
          map.easeTo({ center: [focus.lng, focus.lat], zoom: 15, pitch: 28, duration: 450 });
        }
      }
    }

    map.on('load', function() {
      isLoaded = true;
      try { map.resize(); } catch (e) {}
      var emptyGeo = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } };
      map.addSource('route-solid-src', { type: 'geojson', data: emptyGeo });
      map.addSource('route-dashed-src', { type: 'geojson', data: emptyGeo });
      map.addLayer({
        id: 'route-line-solid',
        type: 'line',
        source: 'route-solid-src',
        paint: { 'line-color': '#6926D9', 'line-width': 4, 'line-opacity': 0.92 }
      });
      map.addLayer({
        id: 'route-line-dashed',
        type: 'line',
        source: 'route-dashed-src',
        paint: { 'line-color': '#6926D9', 'line-width': 3.5, 'line-opacity': 0.85, 'line-dasharray': [2, 2] }
      });
      sendToRN({ type: 'mapReady' });
    });

    map.on('error', function(e) {
      if (!map.isStyleLoaded()) {
        sendToRN({ type: 'tileError', message: (e && e.error && e.error.message) || 'Tile load error' });
      }
    });

    map.on('click', function(e) {
      sendToRN({ type: 'mapClick', lat: e.lngLat.lat, lng: e.lngLat.lng });
    });

    function handleMsg(raw) {
      try {
        var data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (data && data.type === 'sync') syncState(data);
        if (data && data.type === 'zoomIn') { userInteracting = true; map.zoomIn({ duration: 250 }); }
        if (data && data.type === 'zoomOut') { userInteracting = true; map.zoomOut({ duration: 250 }); }
        if (data && data.type === 'recenter') {
          userInteracting = false;
          lastBoundsKey = '';
          lastCenterKey = '';
          var target = isCoord(data.center) ? [data.center.lng, data.center.lat] : [${defaultLng}, ${defaultLat}];
          map.flyTo({ center: target, zoom: 15, pitch: 30, bearing: 0, duration: 450 });
        }
      } catch (e) {}
    }
    window.addEventListener('message', function(ev) { handleMsg(ev.data); });
    document.addEventListener('message', function(ev) { handleMsg(ev.data); });
    function cleanupNativeMap() {
      if (animFrameId) { cancelAnimationFrame(animFrameId); animFrameId = null; }
      if (ro) { try { ro.disconnect(); } catch (e) {} ro = null; }
      try { map.remove(); } catch (e) {}
    }
    window.addEventListener('pagehide', cleanupNativeMap);
    window.addEventListener('beforeunload', cleanupNativeMap);
    })();
  </script>
</body>
</html>`;
  }, [initialLat, initialLng]);

  const handleZoomIn = () => {
    if (Platform.OS === 'web') {
      if (webMapRef.current) {
        webStateRef.current.userInteracting = true;
        webMapRef.current.zoomIn({ duration: 250 });
      }
    } else {
      webViewRef.current?.postMessage(JSON.stringify({ type: 'zoomIn' }));
    }
  };

  const handleZoomOut = () => {
    if (Platform.OS === 'web') {
      if (webMapRef.current) {
        webStateRef.current.userInteracting = true;
        webMapRef.current.zoomOut({ duration: 250 });
      }
    } else {
      webViewRef.current?.postMessage(JSON.stringify({ type: 'zoomOut' }));
    }
  };

  const handleRecenter = () => {
    onRecenterUser?.();
    const target = safeDriver || safeCenter || safePickup || DEFAULT_COUNTRY.defaultCenter;
    if (Platform.OS === 'web') {
      const map = webMapRef.current;
      const maplibregl = typeof window !== 'undefined' ? (window as any).maplibregl : null;
      if (map) {
        webStateRef.current.userInteracting = false;
        webStateRef.current.lastBoundsKey = '';
        webStateRef.current.lastCenterKey = '';
        if (safePickup && safeDropoff && maplibregl) {
          const b = new maplibregl.LngLatBounds(
            [safePickup.lng, safePickup.lat],
            [safePickup.lng, safePickup.lat]
          );
          b.extend([safeDropoff.lng, safeDropoff.lat]);
          if (safeDriver) b.extend([safeDriver.lng, safeDriver.lat]);
          map.fitBounds(b, { padding: 56, maxZoom: 16, duration: 450 });
        } else {
          map.flyTo({
            center: [target.lng, target.lat],
            zoom: 15,
            pitch: 30,
            bearing: 0,
            duration: 450,
          });
        }
      }
    } else {
      webViewRef.current?.postMessage(JSON.stringify({ type: 'recenter', center: target }));
    }
  };

  const handleRetryMap = () => {
    setTileError(false);
    setTileErrorMessage(null);
    setMapReady(false);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && !(window as any).maplibregl) {
      mapLibreLoaderPromise = null;
    }
    setRetryKey((k) => k + 1);
  };

  const isStale = Boolean(
    safeDriver && !isSimulated && staleTick >= 0 && isLocationStale(safeDriver.timestamp)
  );

  return (
    <View style={[styles.wrap, fullScreen ? StyleSheet.absoluteFillObject : { height }, fullScreen && { borderRadius: 0, borderWidth: 0 }]}>
      {Platform.OS === 'web' ? (
        <div
          ref={webContainerRef}
          data-testid="tunksgo-map-container"
          style={{ width: '100%', height: '100%', minHeight: fullScreen ? '100%' : height, position: 'relative' }}
        />
      ) : (
        <WebView
          key={`tunksgo-wv-${retryKey}`}
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ html: nativeHtml, baseUrl: 'https://tunksgo.app' }}
          style={StyleSheet.absoluteFillObject}
          javaScriptEnabled
          domStorageEnabled
          androidLayerType="hardware"
          mixedContentMode="always"
          onError={() => {
            setTileError(true);
            setTileErrorMessage('Map WebView failed to load — tap Retry');
          }}
          onHttpError={() => {
            setTileError(true);
          }}
          onRenderProcessGone={() => {
            setMapReady(false);
            setRetryKey((k) => k + 1);
          }}
          onContentProcessDidTerminate={() => {
            setMapReady(false);
            setRetryKey((k) => k + 1);
          }}
          onMessage={(event) => {
            try {
              const data = JSON.parse(event.nativeEvent.data);
              if (data?.type === 'mapReady') {
                setTileError(false);
                setTileErrorMessage(null);
                setMapReady(true);
              }
              if (data?.type === 'tileError') {
                setTileError(true);
                if (typeof data.message === 'string') setTileErrorMessage(data.message);
              }
              if (data?.type === 'mapClick' && typeof data.lat === 'number' && typeof data.lng === 'number') {
                onMapPickRef.current?.({ lat: data.lat, lng: data.lng });
              }
            } catch {
              // ignore
            }
          }}
        />
      )}

      {isSimulated && (
        <View style={styles.simBanner}>
          <Ionicons name="eye-outline" size={14} color={COLORS.secondary} />
          <Text style={styles.simText}>Guest Demo Map</Text>
        </View>
      )}

      {isStale && (
        <View style={styles.staleBanner}>
          <Ionicons name="warning-outline" size={14} color="#92400E" />
          <Text style={styles.staleText}>Driver GPS signal delayed</Text>
        </View>
      )}

      {(tileError || locationStatus === 'denied' || locationStatus === 'unavailable' || networkError) && (
        <View style={styles.statusBanner}>
          <Ionicons name="alert-circle-outline" size={14} color="#991B1B" />
          <Text style={styles.statusText}>
            {networkError
              ? networkError
              : tileError
              ? tileErrorMessage || 'Map tiles temporarily unavailable — check connection'
              : locationStatus === 'denied'
              ? 'Location permission denied — showing Banjul'
              : 'GPS unavailable — showing default region'}
          </Text>
          {(tileError || networkError) && (
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={handleRetryMap}
              accessibilityLabel="Retry loading map"
            >
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {pickHint && (
        <View style={styles.pickBanner}>
          <Ionicons name="locate" size={14} color="#FFFFFF" />
          <Text style={styles.pickText}>{pickHint}</Text>
        </View>
      )}

      <View style={styles.controlsCol}>
        <TouchableOpacity
          style={styles.ctrlBtn}
          onPress={handleZoomIn}
          accessibilityLabel="Zoom in"
        >
          <Ionicons name="add" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.ctrlBtn}
          onPress={handleZoomOut}
          accessibilityLabel="Zoom out"
        >
          <Ionicons name="remove" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.ctrlBtn}
          onPress={handleRecenter}
          accessibilityLabel="Recenter map"
        >
          <Ionicons name="locate" size={18} color={COLORS.primary} />
        </TouchableOpacity>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
    backgroundColor: '#EDE7F6',
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  simBanner: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.94)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  simText: { fontSize: 11, fontWeight: '700', color: COLORS.secondary },
  staleBanner: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  staleText: { fontSize: 11, fontWeight: '700', color: '#92400E' },
  statusBanner: {
    position: 'absolute',
    bottom: 28,
    left: 12,
    right: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
  },
  statusText: { fontSize: 11, fontWeight: '600', color: '#991B1B', flex: 1 },
  retryBtn: {
    backgroundColor: '#991B1B',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  retryText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  pickBanner: {
    position: 'absolute',
    bottom: 28,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.secondary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  pickText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  controlsCol: {
    position: 'absolute',
    bottom: 44,
    right: 12,
    gap: 6,
  },
  ctrlBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW,
  },
});
