import { checkoutKey } from '../utils/checkoutKey';

test('a retry keeps its key and a changed order gets a new one', () => {
  const ref = { current: {} };
  const first = checkoutKey(ref, 'cart-1');
  expect(first).toMatch(/^[A-Za-z0-9_-]{16,100}$/);
  expect(checkoutKey(ref, 'cart-1')).toBe(first);
  expect(checkoutKey(ref, 'cart-2')).not.toBe(first);
});
