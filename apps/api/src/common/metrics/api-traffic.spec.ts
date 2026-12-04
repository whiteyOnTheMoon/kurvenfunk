import { apiTraffic, monitoringTokenMatches, recordResponse } from './api-traffic';

describe('api traffic counters (29.272)', () => {
  it('counts requests and 5xx answers', () => {
    const before = apiTraffic();
    recordResponse(200);
    recordResponse(404);
    recordResponse(503);
    const after = apiTraffic();
    expect(after.requests - before.requests).toBe(3);
    expect(after.serverErrors - before.serverErrors).toBe(1);
  });

  it('only accepts the exact configured token', () => {
    expect(monitoringTokenMatches(undefined, 'x')).toBe(false);
    expect(monitoringTokenMatches('', '')).toBe(false);
    expect(monitoringTokenMatches('secret-token', 'secret-token')).toBe(true);
    expect(monitoringTokenMatches('secret-token', 'secret-tokem')).toBe(false);
    expect(monitoringTokenMatches('secret-token', 'short')).toBe(false);
    expect(monitoringTokenMatches('secret-token', ['secret-token'])).toBe(false);
  });
});
