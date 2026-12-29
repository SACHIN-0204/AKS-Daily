// The same request body keeps the same key until the order is saved; any change gets a new one.
const random = () =>
  window.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

export const checkoutKey = (ref, body) => {
  if (ref.current.body !== body) ref.current = { body, key: random() };
  return ref.current.key;
};
