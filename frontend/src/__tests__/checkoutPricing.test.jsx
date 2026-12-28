import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { configureStore } from '@reduxjs/toolkit';
import cartReducer, { addToCart } from '../redux/cartSlice';
import { AuthContext } from '../context/AuthContext';
import Checkout from '../pages/Checkout';

const json = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });

const setup = ({ user, calls }) => {
  global.fetch = jest.fn((url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, opts });
    if (u.startsWith('/api/store/config')) return json({ deliveryFee: 40, freeDeliveryAbove: 500, studentDiscountPercent: 10, slotsEnabled: true, serviceAreaEnabled: true });
    if (u.startsWith('/api/store/slots')) return json({ enabled: true, days: [{ date: '2026-11-19', label: 'Tomorrow', slots: [{ id: 'slot-1', label: '10 AM - 12 PM' }] }] });
    if (u.startsWith('/api/store/pincode')) return json({ serviceable: true });
    if (u.startsWith('/api/me/addresses')) return json({ addresses: [] });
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

test('a typed college email earns nothing: a code must be verified, and only the server total is confirmed', async () => {
  const calls = [];
  setup({ user: { token: 'tok', phone: '9876543210' }, calls });
  await screen.findByText('₹240.00');

  fireEvent.click(screen.getByLabelText(/i am a student/i));
  fireEvent.change(screen.getByPlaceholderText(/college email/i), { target: { value: 'me@iet.ac.in' } });
  fireEvent.click(screen.getByRole('button', { name: /send code/i }));
  fireEvent.change(await screen.findByPlaceholderText(/6-digit code/i), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: /^verify$/i }));

  await waitFor(() => expect(calls.some((c) => c.url === '/api/me/student/verify')).toBe(true));
  expect(calls.some((c) => c.url === '/api/orders')).toBe(false); // verifying never places an order
  const quote = calls.filter((c) => c.url === '/api/orders/quote').pop();
  expect(quote.opts.headers.Authorization).toBe('Bearer tok');
  expect(quote.opts.body).not.toMatch(/studentEmail|iet\.ac\.in/);
});

test('the order carries the total the customer saw, for the server to compare', async () => {
  const calls = [];
  setup({ user: { token: 'tok', phone: '9876543210' }, calls });
  await screen.findByText('₹240.00');
  fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Riya Sharma' } });
  fireEvent.change(screen.getByLabelText(/street address/i), { target: { value: '12 MG Road' } });
  fireEvent.change(screen.getByLabelText(/pin code/i), { target: { value: '452001' } });
  await screen.findByRole('option', { name: /10 AM - 12 PM/ });
  fireEvent.change(screen.getByLabelText(/delivery time/i), { target: { value: 'slot-1' } });
  fireEvent.click(screen.getByRole('button', { name: /place order/i }));
  await screen.findByText('ORDER SUCCESS PAGE');
  expect(JSON.parse(calls.find((c) => c.url === '/api/orders').opts.body).expectedTotal).toBe(240);
});
