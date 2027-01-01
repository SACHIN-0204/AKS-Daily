import { STORE } from "../config/store";

const money = (n) => `₹${Number(n).toFixed(2)}`;

// A wa.me link with the number accepts pre-filled text. The store's QR short link
// (wa.me/message/...) does not, so it is only used for "just chat" links.
export const whatsappOrderUrl = (text) =>
  `https://wa.me/${STORE.whatsappNumber}?text=${encodeURIComponent(text)}`;

// Prices here are what the customer sees; the store confirms the final amount in chat.
export const buildOrderMessage = (t, items, deliveryFee) => {
  const lines = items.map((item, i) => {
    const qty = item.quantity || 1;
    const unit = item.unit ? ` (${item.unit})` : "";
    return `${i + 1}. ${item.name}${unit} x ${qty} = ${money(item.price * qty)}`;
  });
  const subtotal = items.reduce((sum, i) => sum + i.price * (i.quantity || 1), 0);

  return [
    t("wa.msgIntro"),
    "",
    ...lines,
    "",
    `${t("cart.subtotal")}: ${money(subtotal)}`,
    `${t("cart.delivery")}: ${deliveryFee > 0 ? money(deliveryFee) : t("common.free")}`,
    `${t("cart.total")}: ${money(subtotal + deliveryFee)}`,
    "",
    `${t("wa.msgName")}:`,
    `${t("wa.msgAddress")}:`,
  ].join("\n");
};
