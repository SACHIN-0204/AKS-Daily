import React from "react";
import { Link } from "react-router-dom";
import InfoPage from "../components/InfoPage";
import { STORE } from "../config/store";

// Public page: Google Play asks for a web address where people can learn how to delete their account.
const DeleteAccount = () => (
    <InfoPage
        title="Delete your account"
        subtitle="How to remove your account and personal data from AKS Daily."
        updated={STORE.lastUpdated}
    >
        <h2>In the app or on the website</h2>
        <ol>
            <li>Sign in with your mobile number or email.</li>
            <li>Open <Link to="/profile">My Profile</Link>.</li>
            <li>Scroll to <strong>Delete my account</strong>, type DELETE and confirm.</li>
        </ol>
        <p>If you have an order that is still on its way, wait until it is delivered (or cancel it) first.</p>

        <h2>What is deleted</h2>
        <ul>
            <li>Your name, mobile number, email address, password and saved addresses are removed immediately.</li>
            <li>Past orders are kept for accounting and tax records, but your name, phone number and street address are removed from them.</li>
            <li>You will be signed out everywhere. This cannot be undone, but you can sign up again later as a new customer.</li>
        </ul>

        <h2>Cannot sign in?</h2>
        <p>
            Contact us from the phone number or email on your account at <a href={`mailto:${STORE.email}`}>{STORE.email}</a> or{" "}
            <a href={STORE.phoneHref}>{STORE.phone}</a> and we will delete it for you within 7 days.
        </p>
    </InfoPage>
);

export default DeleteAccount;
