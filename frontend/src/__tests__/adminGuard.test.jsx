import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import App from '../App';
import store from '../redux/store';
import { AuthProvider } from '../context/AuthContext';
import { LanguageProvider } from '../i18n/LanguageContext';

const ADMIN_PATHS = ['/admin', '/admin/add-product', '/admin/orders', '/admin/products', '/admin/users', '/admin/edit-product/abc'];
const PRIVATE_APIS = ['/api/analytics', '/api/orders', '/api/auth/users', '/api/products/admin'];

const reply = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

// `saved` is what the browser claims, `server` is what /api/me really answers
const open = (path, saved, server) => {
  localStorage.clear();
  if (saved) localStorage.setItem('userInfo', JSON.stringify(saved));
  window.history.pushState({}, '', path);
  global.fetch = jest.fn((url) => (url === '/api/me' ? server() : reply(200, [])));
  return render(
    <Provider store={store}><LanguageProvider><AuthProvider><App /></AuthProvider></LanguageProvider></Provider>
  );
};
const privateCalls = () => global.fetch.mock.calls.filter(([url]) => PRIVATE_APIS.some((p) => String(url).startsWith(p)));

beforeAll(() => { window.scrollTo = () => {}; });

describe.each(ADMIN_PATHS)('%s', (path) => {
  test('sends a signed-out visitor to login', async () => {
    open(path, null, () => reply(401, {}));
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(privateCalls()).toHaveLength(0);
  });

  test('turns away a customer who edited their saved role to admin', async () => {
    open(path, { token: 't', role: 'admin' }, () => reply(200, { role: 'user' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(privateCalls()).toHaveLength(0);
  });
});

test('signs out an expired session', async () => {
  open('/admin/users', { token: 'old', role: 'admin' }, () => reply(401, {}));
  await waitFor(() => expect(window.location.pathname).toBe('/login'));
  expect(localStorage.getItem('userInfo')).toBeNull();
});

test('shows nothing private when the server cannot be asked', async () => {
  open('/admin/users', { token: 't', role: 'admin' }, () => Promise.reject(new Error('offline')));
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/i);
  expect(privateCalls()).toHaveLength(0);
});

test('lets a real admin in', async () => {
  open('/admin/users', { token: 't', role: 'admin' }, () => reply(200, { role: 'admin' }));
  expect(await screen.findByText('User Directory')).toBeInTheDocument();
});
