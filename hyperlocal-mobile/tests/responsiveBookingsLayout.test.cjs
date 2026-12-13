const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('worker booking actions use responsive wrapping and no fixed OTP width', () => {
  const sourcePath = path.resolve(__dirname, '../src/app/(worker)/bookings.tsx');
  const source = fs.readFileSync(sourcePath, 'utf8');

  assert.match(source, /useWindowDimensions/);
  assert.match(source, /isNarrowScreen\s*=\s*viewportWidth\s*<\s*430/);
  assert.match(source, /cardFooterNarrow/);
  assert.match(source, /actionRowWrap/);
  assert.match(source, /otpActionRow/);
  assert.match(source, /otpInput/);
  assert.doesNotMatch(source, /width:\s*110/);
  assert.match(source, /flexWrap:\s*'wrap'/);
  assert.match(source, /maxWidth:\s*760/);
});
