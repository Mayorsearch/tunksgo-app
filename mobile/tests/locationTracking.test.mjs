import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('Mobile GPS filtering & vehicle marker interpolation', () => {
  it('calculates bearing, interpolates coordinates, and detects stale timestamps', async () => {
    const { computeBearingDeg, interpolateCoord, isLocationStale } = await import(
      '../dist-test/vehicleInterpolation.js'
    );

    const north = computeBearingDeg({ lat: 13.45, lng: -16.58 }, { lat: 13.46, lng: -16.58 });
    assert.ok(north < 1 || north > 359);

    const east = computeBearingDeg({ lat: 13.45, lng: -16.58 }, { lat: 13.45, lng: -16.57 });
    assert.ok(Math.abs(east - 90) < 1);

    const mid = interpolateCoord({ lat: 13.44, lng: -16.6 }, { lat: 13.46, lng: -16.58 }, 0.5);
    assert.ok(Math.abs(mid.lat - 13.45) < 1e-6);
    assert.ok(Math.abs(mid.lng - -16.59) < 1e-6);

    const now = Date.now();
    assert.equal(isLocationStale(now - 5_000, now, 30_000), false);
    assert.equal(isLocationStale(now - 45_000, now, 30_000), true);
  });
});

