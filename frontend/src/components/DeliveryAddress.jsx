import React, { useContext, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { useT } from "../i18n/LanguageContext";
import { STORE } from "../config/store";

// Shows the customer's default saved address. Guests, and customers with no
// saved address yet, see the store's delivery area instead.
const DeliveryAddress = ({ onClick }) => {
    const { user } = useContext(AuthContext);
    const { t } = useT();
    const { pathname } = useLocation();
    const [saved, setSaved] = useState(null);
    const token = user?.token;

    // refetch on navigation, so an address changed in Profile or Checkout shows up
    useEffect(() => {
        if (!token) {
            setSaved(null);
            return undefined;
        }
        let alive = true;
        (async () => {
            try {
                const res = await fetch("/api/me/addresses", { headers: { Authorization: `Bearer ${token}` } });
                const data = await res.json();
                if (!alive || !res.ok) return;
                const list = data.addresses || [];
                setSaved(list.find((a) => a.isDefault) || list[0] || null);
            } catch {
                /* offline: keep what is already shown */
            }
        })();
        return () => { alive = false; };
    }, [token, pathname]);

    const place = saved
        ? `${saved.city} ${saved.zipCode}`
        : `${STORE.defaultCity} ${STORE.servicePincodes[0]}`;

    return (
        <Link to={user ? "/profile" : "/shipping"} className="navbar-address" onClick={onClick} title={saved ? `${saved.street}, ${place}` : place}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.800 12 21 12 21z" />
                <circle cx="12" cy="9.500" r="2.500" />
            </svg>
            <span className="navbar-address-text">
                <span className="navbar-address-label">{t("nav.deliverTo")}</span>
                <span className="navbar-address-place">{place}</span>
            </span>
        </Link>
    );
};

export default DeliveryAddress;
