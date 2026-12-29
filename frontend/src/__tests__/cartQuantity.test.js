import reducer, { addItem, addToCart, MAX_QTY } from '../redux/cartSlice';

const item = { _id: 'a', price: 10, stock: 500 };
const quantityAfter = (action, start = []) => reducer({ cartItems: start }, action).cartItems[0].quantity;

test('cart quantities stay whole numbers from 1 to the limit', () => {
  const cases = [[0, 1], [-5, 1], [1.9, 1], ['abc', 1], [99, 99], [100, MAX_QTY], [1e9, MAX_QTY]];
  cases.forEach(([given, expected]) => expect(quantityAfter(addToCart({ ...item, quantity: given }))).toBe(expected));
});

test('adding repeatedly stops at the limit or the stock, whichever is lower', () => {
  expect(quantityAfter(addItem({ ...item, quantity: 5 }), [{ ...item, quantity: 97 }])).toBe(99);
  expect(quantityAfter(addItem({ ...item, stock: 3, quantity: '2' }), [{ ...item, quantity: 2 }])).toBe(3);
});
