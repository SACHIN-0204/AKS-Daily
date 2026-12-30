import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link, useNavigate } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { clearToCart } from "../redux/cartSlice";
import { STORE } from "../config/store";
import { useStoreConfig } from "../hooks/useStoreConfig";
import { payForOrder, PaymentCancelled } from "../utils/razorpay";
import { useT } from "../i18n/LanguageContext";
import PhoneLogin from "../components/PhoneLogin";
import { checkoutKey } from "../utils/checkoutKey";
import StudentDiscount from "../components/StudentDiscount";
import "../styles/product.css";

const NEW_ADDRESS = "new";
const emptyAddress = () => ({ fullName: "", street: "", city: STORE.defaultCity, state: STORE.defaultState, zipCode: "" });
const money = (n) => `₹${Number(n || 0).toFixed(2)}`;

// The page only says WHAT the customer wants, WHERE, WHEN and HOW they pay.
// Every price on screen comes from the server quote, and the server re-prices the order itself.
const Checkout = () => {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { t, tm } = useT();
  const cartItems = useSelector((state) => state.cart.cartItems);
  const { user } = useContext(AuthContext);
  const token = user?.token || "";
  const config = useStoreConfig();

  const [savedAddresses, setSavedAddresses] = useState([]);
  const [addressChoice, setAddressChoice] = useState(NEW_ADDRESS);
  const [address, setAddress] = useState(emptyAddress);
  const [phone, setPhone] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash on Delivery");
  const [editingAddress, setEditingAddress] = useState(false);
  const [studentBypass, setStudentBypass] = useState(false);
  const [requote, setRequote] = useState(0); // bump to fetch a fresh total

  const [pinState, setPinState] = useState("idle"); // idle | ok | no
  const [slotDays, setSlotDays] = useState(null);   // null = still loading
  const [slotId, setSlotId] = useState("");

  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoting, setQuoting] = useState(false);

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState({ type: "", text: "" });
  // An online order that was created but not yet paid. Retrying pays THIS order; it never creates a second one.
  const [pendingOrder, setPendingOrder] = useState(null);
  const submitting = useRef(false);
  const attempt = useRef({}); // repeated "Place order" of the same cart must not create two orders

  const orderItems = useMemo(
    () => cartItems.map((item) => ({ productId: item._id, quantity: item.quantity })),
    [cartItems]
  );

  // ---- saved addresses and phone (once the customer is signed in)
  useEffect(() => {
    if (!token) return undefined;
    let alive = true;
    setPhone((p) => p || user?.phone || "");
    fetch("/api/me/addresses", { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : { addresses: [] }))
      .then((data) => {
        if (!alive) return;
        const list = data.addresses || [];
        setSavedAddresses(list);
        const first = list.find((a) => a.isDefault) || list[0];
        if (first) {
          setAddressChoice(first._id);
          setAddress({ fullName: first.fullName, street: first.street, city: first.city, state: first.state, zipCode: first.zipCode });
          setPhone((p) => first.phone || p);
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [token, user?.phone]);

  const chooseAddress = (value) => {
    setAddressChoice(value);
    setEditingAddress(false);
    if (value === NEW_ADDRESS) return setAddress(emptyAddress());
    const a = savedAddresses.find((x) => x._id === value);
    if (a) {
      setAddress({ fullName: a.fullName, street: a.street, city: a.city, state: a.state, zipCode: a.zipCode });
      if (a.phone) setPhone(a.phone);
    }
  };

  // ---- PIN code service area
  useEffect(() => {
    if (!config.serviceAreaEnabled || !/^\d{6}$/.test(address.zipCode)) { setPinState("idle"); return undefined; }
    let alive = true;
    fetch(`/api/store/pincode/${address.zipCode}`)
      .then((r) => r.json())
      .then((d) => alive && setPinState(d.serviceable ? "ok" : "no"))
      .catch(() => alive && setPinState("idle"));
    return () => { alive = false; };
  }, [address.zipCode, config.serviceAreaEnabled]);

  // ---- delivery slots
  useEffect(() => {
    if (!token || !config.slotsEnabled) { setSlotDays([]); return undefined; }
    let alive = true;
    fetch("/api/store/slots")
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        const days = d.days || [];
        setSlotDays(days);
        // Keep the chosen slot if it is still open, otherwise preselect the earliest one
        setSlotId((current) => (days.some((day) => day.slots.some((s) => s.id === current)) ? current : days[0]?.slots[0]?.id || ""));
      })
      .catch(() => alive && setSlotDays([]));
    return () => { alive = false; };
  }, [token, config.slotsEnabled]);

  // ---- server quote (debounced)
  useEffect(() => {
    if (!orderItems.length) return undefined;
    let alive = true;
    setQuoting(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/orders/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ orderItems, studentBypass }),
        });
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok) throw new Error(data.message || t("checkout.err.quote"));
        setQuote(data);
        setQuoteError("");
      } catch (err) {
        if (alive) { setQuote(null); setQuoteError(tm(err.message)); }
      } finally {
        if (alive) setQuoting(false);
      }
    }, 300);
    return () => { alive = false; clearTimeout(timer); };
  }, [orderItems, studentBypass, token, requote]); // eslint-disable-line react-hooks/exhaustive-deps

  const unavailable = quote?.unavailable || [];
  const blocked = unavailable.length > 0 || pinState === "no";

  const setField = (field) => (e) => setAddress((a) => ({ ...a, [field]: e.target.value }));

  const finish = (order, online) => {
    dispatch(clearToCart());
    navigate("/order-success", { state: { orderId: order._id, orderNumber: order.orderNumber, online, qr: order.paymentMethod === "UPI QR" } });
  };

  const pay = async (order) => {
    try {
      await payForOrder({ orderId: order._id, token, prefill: { name: address.fullName, contact: phone, email: user?.email } });
      finish(order, true);
    } catch (err) {
      if (err instanceof PaymentCancelled) {
        setPendingOrder(order);
        setMessage({ type: "error", text: t("checkout.payInterrupted") });
      } else {
        setPendingOrder(order);
        setMessage({ type: "error", text: tm(err.message) });
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting.current) return;
    setMessage({ type: "", text: "" });

    if (!token) return setMessage({ type: "error", text: t("checkout.err.login") });
    if (!orderItems.length) return setMessage({ type: "error", text: t("checkout.err.empty") });
    if (pinState === "no") return setMessage({ type: "error", text: t("checkout.err.pin") });
    if (config.slotsEnabled && !slotId) return setMessage({ type: "error", text: t("checkout.err.slot") });
    if (studentBypass && !quote?.studentDiscountApplied) return setMessage({ type: "error", text: t("checkout.err.student") });

    submitting.current = true;
    setLoading(true);
    try {
      // A payment that was started earlier is finished first, instead of placing a duplicate order
      if (pendingOrder) {
        await pay(pendingOrder);
        return;
      }

      const body = JSON.stringify({
          orderItems,
          address,
          contactPhone: phone.trim(),
          ...(config.slotsEnabled ? { deliverySlot: slotId } : {}),
          paymentMethod,
          studentBypass,
          expectedTotal: quote.totalPrice,
        });
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": checkoutKey(attempt, body) },
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (data.priceChanged) setRequote((n) => n + 1);
      if (!res.ok) throw new Error(data.message || t("checkout.err.place"));
      attempt.current = {}; // saved: the next order gets a new key

      if (paymentMethod === "Razorpay") await pay(data.order);
      else finish(data.order, false);
    } catch (err) {
      setMessage({ type: "error", text: tm(err.message || t("checkout.err.place")) });
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  // ---------------------------------------------------------------- screens
  if (!cartItems.length) {
    return (
      <div className="product-detail-page">
        <div className="product-detail-card">
          <h1>{t("checkout.emptyTitle")}</h1>
          <p>{t("checkout.emptyText")}</p>
          <Link to="/shop" className="view-details-button">{t("success.continue")}</Link>
        </div>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="product-detail-page">
        <div className="product-detail-card">
          <h1>{t("checkout.title")}</h1>
          <PhoneLogin heading={t("checkout.verifyHeading")} hint={t("checkout.verifyHint")} />
          <p style={{ marginTop: 16 }}>
            {t("checkout.preferEmail")} <Link to="/login" state={{ from: "/checkout" }}>{t("checkout.loginEmail")}</Link>
          </p>
          <p><Link to="/contact" className="contact-link">{t("checkout.contact")}</Link></p>
          <Link to="/cart" className="back-link">{t("checkout.backToCart")}</Link>
        </div>
      </div>
    );
  }

  const total = quote ? money(quote.totalPrice) : "";
  const submitLabel = loading
    ? t("checkout.processing")
    : pendingOrder
      ? t("checkout.payNow", { total: money(pendingOrder.totalPrice) })
      : paymentMethod === "Razorpay" ? t("checkout.placePay") : t("checkout.place");
  const slotsMissing = config.slotsEnabled && slotDays !== null && slotDays.length === 0;

  // A complete saved address is shown as a summary. The fields open if something needs fixing.
  const showSummary = addressChoice !== NEW_ADDRESS && !editingAddress && pinState !== "no" && /^[6-9]\d{9}$/.test(phone);
  const upiLink = quote && STORE.upiId
    ? `upi://pay?pa=${encodeURIComponent(STORE.upiId)}&pn=${encodeURIComponent(STORE.name)}&am=${Number(quote.totalPrice).toFixed(2)}&cu=INR`
    : "";

  return (
    <div className="product-detail-page">
      <div className="cart-layout">
        <form className="product-detail-card" onSubmit={handleSubmit}>
          <h1>{t("checkout.title")}</h1>
          <h3>{t("checkout.details")}</h3>

          {savedAddresses.length > 0 && (
            <div className="form-group">
              <label htmlFor="saved-address">{t("checkout.deliverTo")}</label>
              <select id="saved-address" value={addressChoice} onChange={(e) => chooseAddress(e.target.value)} disabled={Boolean(pendingOrder)}>
                {savedAddresses.map((a) => (
                  <option key={a._id} value={a._id}>
                    {a.fullName}, {a.street}, {a.zipCode}{a.isDefault ? t("checkout.default") : ""}
                  </option>
                ))}
                <option value={NEW_ADDRESS}>{t("checkout.newAddress")}</option>
              </select>
            </div>
          )}

          {showSummary ? (
            <div className="form-group">
              <p>
                <strong>{address.fullName}</strong><br />
                {address.street}, {address.city}, {address.state} {address.zipCode}<br />
                {phone}
              </p>
              {!pendingOrder && (
                <button type="button" className="back-link" onClick={() => setEditingAddress(true)}>{t("checkout.editAddress")}</button>
              )}
            </div>
          ) : (
          <>
          <div className="form-group">
            <label htmlFor="co-name">{t("checkout.fullName")}</label>
            <input id="co-name" required minLength={2} maxLength={80} value={address.fullName} onChange={setField("fullName")} disabled={Boolean(pendingOrder)} />
          </div>
          <div className="form-group">
            <label htmlFor="co-phone">{t("checkout.phone")}</label>
            <input id="co-phone" type="tel" inputMode="numeric" required pattern="[6-9][0-9]{9}" maxLength={10}
              value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} disabled={Boolean(pendingOrder)} />
          </div>
          <div className="form-group">
            <label htmlFor="co-street">{t("checkout.street")}</label>
            <input id="co-street" required minLength={3} maxLength={200} value={address.street} onChange={setField("street")} disabled={Boolean(pendingOrder)} />
          </div>
          <div className="form-group">
            <label htmlFor="co-city">{t("checkout.city")}</label>
            <input id="co-city" required maxLength={80} value={address.city} onChange={setField("city")} disabled={Boolean(pendingOrder)} />
          </div>
          <div className="form-group">
            <label htmlFor="co-state">{t("checkout.state")}</label>
            <input id="co-state" required maxLength={80} value={address.state} onChange={setField("state")} disabled={Boolean(pendingOrder)} />
          </div>
          <div className="form-group">
            <label htmlFor="co-pin">{t("checkout.pin")}</label>
            <input id="co-pin" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} title={t("checkout.pinTitle")}
              value={address.zipCode} onChange={(e) => setAddress((a) => ({ ...a, zipCode: e.target.value.replace(/\D/g, "") }))} disabled={Boolean(pendingOrder)} />
            {pinState === "ok" && <small style={{ color: "#1f8a43" }}>{t("checkout.pinOk")}</small>}
            {pinState === "no" && <small style={{ color: "#c0392b" }}>{t("checkout.pinNo")}</small>}
          </div>
          </>
          )}

          {config.slotsEnabled && (
            <div className="form-group">
              <label htmlFor="co-slot">{t("checkout.slot")}</label>
              {slotDays === null ? (
                <p>{t("checkout.slotLoading")}</p>
              ) : slotsMissing ? (
                <p style={{ color: "#c0392b" }}>{t("checkout.slotNone")}</p>
              ) : (
                <select id="co-slot" required value={slotId} onChange={(e) => setSlotId(e.target.value)} disabled={Boolean(pendingOrder)}>
                  <option value="" disabled>—</option>
                  {slotDays.map((day) => (
                    <optgroup key={day.date} label={day.label}>
                      {day.slots.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </optgroup>
                  ))}
                </select>
              )}
            </div>
          )}

          <h3>{t("checkout.payMethod")}</h3>
          <div className="form-group">
            <label>
              <input type="radio" name="pay" checked={paymentMethod === "Cash on Delivery"} onChange={() => setPaymentMethod("Cash on Delivery")} disabled={Boolean(pendingOrder)} /> {t("checkout.cod")}
            </label>
            <br />
            <label>
              <input type="radio" name="pay" checked={paymentMethod === "UPI QR"} onChange={() => setPaymentMethod("UPI QR")} disabled={Boolean(pendingOrder)} /> {t("checkout.upiQr")}
            </label>
            {config.razorpayEnabled && (
              <>
                <br />
                <label>
                  <input type="radio" name="pay" checked={paymentMethod === "Razorpay"} onChange={() => setPaymentMethod("Razorpay")} disabled={Boolean(pendingOrder)} /> {t("checkout.online")}
                </label>
              </>
            )}
          </div>

          {paymentMethod === "UPI QR" && quote && (
            <div style={{ textAlign: "center" }}>
              <img src={STORE.upiQrImage} alt={t("checkout.qrAlt")} style={{ width: 220, maxWidth: "100%" }} />
              <p><strong>{t("checkout.payExactly", { total })}</strong></p>
              {upiLink && <p><a href={upiLink}>{t("checkout.openUpi")}</a></p>}
              <p><small>{t("checkout.qrNote")}</small></p>
            </div>
          )}

          <StudentDiscount token={token} checked={studentBypass} onToggle={setStudentBypass} onVerified={() => setRequote((n) => n + 1)} />

          {message.text && <div className={`auth-message ${message.type}`}>{message.text}</div>}
          {pendingOrder && (
            <p>{t("checkout.savedPre")} <Link to="/myorders">{t("success.viewAll")}</Link>{t("checkout.savedPost")}</p>
          )}

          <button type="submit" className="view-details-button" disabled={loading || (!pendingOrder && (blocked || quoting || !quote || slotsMissing))}>
            {submitLabel}
          </button>
          <Link to="/cart" className="back-link">{t("checkout.backToCart")}</Link>
        </form>

        <aside className="cart-summary-card">
          <h3>{t("checkout.summary")}</h3>
          {cartItems.map((item) => (
            <div className="summary-row" key={item._id}><span>{item.name}</span><span>× {item.quantity}</span></div>
          ))}
          {quote ? (
            <>
              <div className="summary-row"><span>{t("checkout.itemsLine")}</span><span>{money(quote.itemsTotal)}</span></div>
              <div className="summary-row"><span>{t("checkout.delivery")}</span><span>{quote.deliveryFee > 0 ? money(quote.deliveryFee) : t("common.free")}</span></div>
              {quote.discount > 0 && <div className="summary-row"><span>{t("checkout.discount")}</span><span>−{money(quote.discount)}</span></div>}
              <div className="summary-row total-row"><strong>{t("checkout.total")}</strong><strong>{total}</strong></div>
            </>
          ) : (
            <p>{quoteError || (quoting ? t("checkout.calculating") : t("checkout.totalHere"))}</p>
          )}
          {unavailable.length > 0 && (
            <div className="auth-message error">
              {unavailable.map((u) => (
                <div key={u.productId}>{u.name}: {u.available > 0 ? t("checkout.onlyLeft", { count: u.available }) : t("checkout.gone")}</div>
              ))}
              <Link to="/cart">{t("checkout.updateCart")}</Link>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};

export default Checkout;
