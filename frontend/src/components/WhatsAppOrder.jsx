import React from "react";
import { STORE } from "../config/store";
import { useT } from "../i18n/LanguageContext";
import { buildOrderMessage, whatsappOrderUrl } from "../utils/whatsapp";
import "../styles/whatsapp.css";

// With cart items: sends them as a pre-filled message. Without: QR and chat link only.
const WhatsAppOrder = ({ items = [], deliveryFee = 0, disabled = false }) => {
  const { t } = useT();

  return (
    <div className="wa-order">
      {items.length > 0 && (disabled ? (
        <button type="button" className="wa-button" disabled>{t("wa.order")}</button>
      ) : (
        <a
          className="wa-button"
          href={whatsappOrderUrl(buildOrderMessage(t, items, deliveryFee))}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("wa.order")}
        </a>
      ))}

      <details className="wa-qr">
        <summary>{t("wa.showQr")}</summary>
        <img src={STORE.whatsappQrImage} alt={t("wa.qrAlt")} width="200" height="200" />
        <p>{items.length > 0 ? t("wa.qrNoteCart") : t("wa.qrNote")}</p>
        <a href={STORE.whatsappLink} target="_blank" rel="noopener noreferrer">{t("wa.chat")}</a>
      </details>
    </div>
  );
};

export default WhatsAppOrder;
