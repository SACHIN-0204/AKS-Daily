import { buildOrderMessage, whatsappOrderUrl } from "../utils/whatsapp";
import { translate } from "../i18n/LanguageContext";

const t = (key, vars) => translate("en", key, vars);
const items = [
  { name: "Atta & Rice", unit: "5 kg", price: 250, quantity: 2 },
  { name: "Salt", price: 20 },
];

test("order message lists items, delivery and total", () => {
  const msg = buildOrderMessage(t, items, 40);
  expect(msg).toContain("1. Atta & Rice (5 kg) x 2 = ₹500.00");
  expect(msg).toContain("2. Salt x 1 = ₹20.00");
  expect(msg).toContain("Total: ₹560.00");
});

test("link encodes the message so & and new lines survive", () => {
  const url = new URL(whatsappOrderUrl("A & B\nC"));
  expect(url.href.startsWith("https://wa.me/917489001579?text=")).toBe(true);
  expect(url.searchParams.get("text")).toBe("A & B\nC");
});
