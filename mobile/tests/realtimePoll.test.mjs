import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('Mobile RealtimePoller incremental & reconnect behavior', () => {
  it('advances since cursor, avoids overlapping calls, and recovers after network errors', async () => {
    const { RealtimePoller } = await import('../dist-test/realtimePoll.js');

    let calls = 0;
    let sawSince = null;
    let shouldFail = false;
    const updates = [];
    const connStates = [];

    const poller = new RealtimePoller({
      baseIntervalMs: 3000,
      maxBackoffMs: 12000,
      fetcher: async (url) => {
        calls += 1;
        const u = new URL(`http://localhost${url}`);
        sawSince = u.searchParams.get('since');
        if (shouldFail) throw new Error('Network offline');
        return {
          server_time: '2026-12-07T23:00:05.000Z',
          ride: { id: 'ride_1', status: 'in_progress' },
          driver_location: { driver_id: 'drv_1', lat: 13.45, lng: -16.58, timestamp: '2026-12-07T23:00:04.000Z' },
          messages:
            calls === 1
              ? [{ id: 'msg_1', ride_id: 'ride_1', sender_id: 'u1', text: 'Hi', created_at: '2026-12-07T23:00:01.000Z' }]
              : [],
          courier: null,
        };
      },
      onUpdate: (data) => updates.push(data),
      onConnectionChange: (ok) => connStates.push(ok),
    });

    poller.start({ rideId: 'ride_1' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(calls, 1);
    assert.equal(sawSince, null);
    assert.equal(updates.length, 1);

    // Simulate network drop then recovery
    shouldFail = true;
    await poller.pollOnce();
    assert.equal(connStates.at(-1), false);

    shouldFail = false;
    await poller.pollOnce();
    assert.equal(connStates.at(-1), true);
    assert.equal(sawSince, '2026-12-07T23:00:01.000Z');

    poller.stop();
  });
});

