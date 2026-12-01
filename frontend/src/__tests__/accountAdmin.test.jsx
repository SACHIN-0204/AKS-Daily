import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import Profile from '../pages/Profile';
import AdminOrders from '../pages/AdminOrders';

const json = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });

describe('Profile: delete account', () => {
  const setup = (fetchImpl) => {
    const logout = jest.fn();
    global.fetch = jest.fn(fetchImpl);
    render(
      <AuthContext.Provider value={{ user: { token: 'tok', name: 'Riya', phone: '9876543210' }, logout }}>
        <MemoryRouter initialEntries={['/profile']}>
          <Routes>
            <Route path="/profile" element={<Profile />} />
            <Route path="/" element={<div>HOME PAGE</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );
    return logout;
  };
  const base = (url) => (String(url).includes('addresses') ? json({ addresses: [] }) : json({ orders: [] }));

  test('needs the word DELETE, then deletes, signs out and goes home', async () => {
    const logout = setup((url, opts) => (opts?.method === 'DELETE' ? json({ message: 'Your account has been deleted.' }) : base(url)));

    fireEvent.click(await screen.findByRole('button', { name: /delete my account/i }));
    const confirmBtn = screen.getByRole('button', { name: /yes, delete my account/i });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value: 'delete' } });
    expect(confirmBtn).toBeDisabled(); // must be exactly DELETE
    fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value: 'DELETE' } });
    fireEvent.click(confirmBtn);

    expect(await screen.findByText('HOME PAGE')).toBeInTheDocument();
    const call = global.fetch.mock.calls.find(([, o]) => o?.method === 'DELETE');
    expect(call[0]).toBe('/api/me');
    expect(JSON.parse(call[1].body)).toEqual({ confirm: 'DELETE' });
    expect(call[1].headers.Authorization).toBe('Bearer tok');
    expect(logout).toHaveBeenCalled();
  });

  test('shows the server reason and stays signed in when deletion is refused', async () => {
    const logout = setup((url, opts) =>
      opts?.method === 'DELETE' ? json({ message: 'You have an order in progress. Please wait until it is delivered, or cancel it first, then delete your account.' }, false) : base(url));

    fireEvent.click(await screen.findByRole('button', { name: /delete my account/i }));
    fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value: 'DELETE' } });
    fireEvent.click(screen.getByRole('button', { name: /yes, delete my account/i }));

    expect(await screen.findByText(/order in progress/i)).toBeInTheDocument();
    expect(logout).not.toHaveBeenCalled();
  });
});

describe('Admin orders: refunds', () => {
  const order = (over) => ({
    _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', user: { username: 'Riya' }, totalPrice: 250, createdAt: '2026-11-18T05:00:00Z',
    paymentMethod: 'Razorpay', status: 'cancelled', paymentStatus: 'refund_pending', ...over,
  });

  const setup = (orders, putResult) => {
    window.confirm = jest.fn(() => true);
    global.fetch = jest.fn((url, opts = {}) => (opts.method === 'PUT' ? putResult : json({ orders })));
    render(
      <AuthContext.Provider value={{ user: { token: 'admintok', role: 'admin' } }}>
        <MemoryRouter><AdminOrders /></MemoryRouter>
      </AuthContext.Provider>
    );
  };

  test('refund_pending order shows a button that records the refund', async () => {
    setup([order()], json({ message: 'Refund marked as done' }));
    fireEvent.click(await screen.findByRole('button', { name: /mark refund done/i }));

    await waitFor(() => expect(screen.getByText('Refunded')).toBeInTheDocument());
    const put = global.fetch.mock.calls.find(([, o]) => o?.method === 'PUT');
    expect(put[0]).toBe('/api/orders/aaaaaaaaaaaaaaaaaaaaaaaa/refunded');
    expect(screen.queryByRole('button', { name: /mark refund done/i })).not.toBeInTheDocument();
  });

  test('other orders have no refund button, and delivered orders cannot be changed', async () => {
    setup([order({ _id: 'b'.repeat(24), paymentStatus: 'paid', status: 'delivered' })], json({}));
    expect(await screen.findByText('Paid')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark refund done/i })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox')).toBeDisabled();
  });
});
