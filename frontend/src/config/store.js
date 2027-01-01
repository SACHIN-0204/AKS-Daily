// Single place for store details used by Contact, FAQ, policy pages and the footer.
// Edit these values and every page updates.
export const STORE = {
    name: "AKS Daily",
    tagline: "Fresh essentials. Every single day.",
    email: "info@aksdaily.com",
    phone: "+91 7489001579",
    phoneHref: "tel:+917489001579",
    address: "Ambamoliya, Indore, Madhya Pradesh, India",
    // WhatsApp ordering. The number (country code, digits only) receives cart orders;
    // the link and QR come from the WhatsApp Business app.
    whatsappNumber: "917489001579",
    whatsappLink: "https://wa.me/message/FPUUARYK4UOTI1",
    whatsappQrImage: "/whatsapp-qr.jpg",
    // Shop payment QR: put your QR image in frontend/public with this name
    upiQrImage: "/shop-qr.png",
    // Optional, for example "yourshop@okbank". Adds a "pay in UPI app" link for customers on their phone.
    upiId: "Q066291209@ybl",
    deliveryFee: 40,
    // PIN codes we deliver to (display only - the server enforces SERVICE_PINCODES in backend/.env)
    servicePincodes: ["452001"],
    defaultCity: "Indore",
    defaultState: "Madhya Pradesh",
    studentDiscountPercent: 10,
    lastUpdated: "October 22, 2026",
};
