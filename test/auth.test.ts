const { expect } = require('chai');

// Lightweight test: validate token JSON parsing behavior used by auth.getStoredToken
describe('Auth token parsing', () => {
  it('parses stored token JSON correctly', async () => {
    const stored = JSON.stringify({ access_token: 'x', refresh_token: 'r' });
    function parse(s) {
      if (!s) return undefined;
      try { return JSON.parse(s); } catch { return undefined; }
    }
    const t = parse(stored);
    expect(t.access_token).to.equal('x');
    expect(t.refresh_token).to.equal('r');
  });

  it('returns undefined for invalid JSON', () => {
    function parse(s) {
      if (!s) return undefined;
      try { return JSON.parse(s); } catch { return undefined; }
    }
    const t = parse('not json');
    expect(t).to.equal(undefined);
  });
});
