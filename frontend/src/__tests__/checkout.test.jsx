import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { configureStore } from '@reduxjs/toolkit';
import cartReducer, { addToCart } from '../redux/cartSlice';
import { AuthContext } from '../context/AuthContext';
import Checkout from '../pages/Checkout';

const json = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });

const setup = ({ user, calls, addresses = [] }) => {
  global.fetch = jest.fn((url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, opts });
    if (u.startsWith('/api/store/config')) return json({ deliveryFee: 40, freeDeliveryAbove: 500, studentDiscountPercent: 10, slotsEnabled: true, serviceAreaEnabled: true });
    if (u.startsWith('/api/store/slots')) return json({ enabled: true, days: [{ date: '2026-11-19', label: 'Tomorrow', slots: [{ id: 'slot-1', label: '10 AM - 12 PM' }] }] });
    if (u.startsWith('/api/store/pincode')) return json({ serviceable: true });
    if (u.startsWith('/api/me/addresses')) return json({ addresses });
    if (u.startsWith('/api/orders/quote')) return json({ itemsTotal: 200, deliveryFee: 40, discount: 0, totalPrice: 240, unavailable: [] });
    if (u === '/api/orders') return json({ order: { _id: 'o1', orderNumber: 'AB-10001', totalPrice: 240 } });
    return json({});
  });
  const store = configureStore({ reducer: { cart: cartReducer } });
  store.dispatch(addToCart({ _id: 'p1', name: 'Atta', price: 100, stock: 9, quantity: 2 }));
  render(
    <Provider store={store}>
      <AuthContext.Provider value={{ user, login: () => {}, logout: () => {} }}>
        <MemoryRouter initialEntries={['/checkout']}>
          <Routes>
            <Route path="/checkout" element={<Checkout />} />
            <Route path="/order-success" element={<div>ORDER SUCCESS PAGE</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </Provider>
  );
  return store;
};

beforeEach(() => localStorage.clear());

test('signed-out customers are asked to verify their mobile number, not shown the address form', async () => {
  setup({ user: null, calls: [] });
  expect(await screen.findByText(/verify your mobile number/i)).toBeInTheDocument();
  expect(screen.queryByLabelText(/street address/i)).not.toBeInTheDocument();
});

test('COD order sends phone, delivery slot and ids only (never prices), then shows success and empties the cart', async () => {
  const calls = [];
  const store = setup({ user: { token: 'tok', phone: '9876543210' }, calls });

  await screen.findByText('₹240.00'); // total comes from the server quote
  fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Riya Sharma' } });
  fireEvent.change(screen.getByLabelText(/street address/i), { target: { value: '12 MG Road' } });
  fireEvent.change(screen.getByLabelText(/pin code/i), { target: { value: '452001' } });
  await screen.findByText(/we deliver to this pin/i);
  await screen.findByRole('option', { name: /10 AM - 12 PM/ });
  fireEvent.change(screen.getByLabelText(/delivery time/i), { target: { value: 'slot-1' } });

  fireEvent.click(screen.getByRole('button', { name: /place order/i }));
  expect(await screen.findByText('ORDER SUCCESS PAGE')).toBeInTheDocument();

  const post = calls.find((c) => c.url === '/api/orders');
  const body = JSON.parse(post.opts.body);
  expect(body.contactPhone).toBe('9876543210');
  expect(body.deliverySlot).toBe('slot-1');
  expect(body.paymentMethod).toBe('Cash on Delivery');
  expect(body.orderItems).toEqual([{ productId: 'p1', quantity: 2 }]);
  expect(JSON.stringify(body)).not.toMatch(/totalPrice|price/); // the server prices the order
  expect(post.opts.headers.Authorization).toBe('Bearer tok');
  await waitFor(() => expect(store.getState().cart.cartItems).toHaveLength(0));
});

test('a PIN we do not serve blocks the order button', async () => {
  const calls = [];
  setup({ user: { token: 'tok', phone: '9876543210' }, calls });
  global.fetch.mockImplementation((url) => {
    const u = String(url);
    if (u.startsWith('/api/store/pincode')) return json({ serviceable: false });
    if (u.startsWith('/api/store/config')) return json({ deliveryFee: 40, freeDeliveryAbove: 500, slotsEnabled: false, serviceAreaEnabled: true });
    if (u.startsWith('/api/orders/quote')) return json({ itemsTotal: 200, deliveryFee: 40, discount: 0, totalPrice: 240, unavailable: [] });
    return json({ addresses: [] });
  });
  fireEvent.change(await screen.findByLabelText(/pin code/i), { target: { value: '110001' } });
  expect(await screen.findByText(/do not deliver to this pin/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /place order/i })).toBeDisabled();
});

test('a saved address is summarised, the earliest slot is preselected, and items are listed', async () => {
  const calls = [];
  setup({ user: { token: 'tok', phone: '9876543210' }, calls, addresses: [{ _id: 'a1', fullName: 'Riya Sharma', street: '12 MG Road', city: 'Indore', state: 'Madhya Pradesh', zipCode: '452001', isDefault: true }] });
  expect(await screen.findByRole('button', { name: /edit address/i })).toBeInTheDocument();
  expect(screen.queryByLabelText(/street address/i)).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText(/delivery time/i)).toHaveValue('slot-1'));
  expect(screen.getByText('Atta')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /edit address/i }));
  expect(screen.getByLabelText(/street address/i)).toHaveValue('12 MG Road');
});

test('Razorpay is hidden and the shop QR is offered instead', async () => {
  setup({ user: { token: 'tok', phone: '9876543210' }, calls: [] });
  await screen.findByText('₹240.00');
  expect(screen.queryByLabelText(/pay online/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/pay by upi qr/i));
  expect(screen.getByAltText(/payment qr code/i)).toHaveAttribute('src', '/shop-qr.png');
  expect(screen.getByText(/pay exactly/i)).toBeInTheDocument();
});
