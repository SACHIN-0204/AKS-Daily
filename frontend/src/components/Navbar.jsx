import React, { useContext, useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { useSelector } from 'react-redux';
import SearchBar from "./SearchBar"
import LanguageToggle from "./LanguageToggle";
import DeliveryAddress from "./DeliveryAddress";
import { useT } from "../i18n/LanguageContext";
import "../styles/navbar.css";

const Icon = ({ children }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
    </svg>
);

const Navbar = () => {
    
    const { user, logout } = useContext(AuthContext);
    const { t } = useT();
    const [menuOpen, setMenuOpen] = useState(false);
    const cartItems = useSelector((state) => state.cart.cartItems);
    const navigate = useNavigate();
    const location = useLocation();
    const showSearch = !location.pathname.startsWith("/admin");

    const handleLogout = () => {
        logout();
        navigate('/login');
        setMenuOpen(false);
    }

    const toggleMenu = () => {
        setMenuOpen((prev) => !prev);
    };

    const closeMenu = () => {
        setMenuOpen(false);
    };

    return (
        <>
        <nav className="navbar">
            <div className="navbar-brand">
               <Link to="/" onClick={closeMenu}>
                   <img src="/logo-navbar.png" alt={t("nav.logoAlt")} className="navbar-logo" />
               </Link>
            </div>

            <DeliveryAddress onClick={closeMenu} />

            {showSearch && (
                <div className="navbar-search">
                    <SearchBar remote placeholder={t("nav.searchPlaceholder")} />
                </div>
            )}

            <button className="navbar-toggle" onClick={toggleMenu} aria-label={t("nav.toggleMenu")}>
                <span className="navbar-toggle-bar"></span>
                <span className="navbar-toggle-bar"></span>
                <span className="navbar-toggle-bar"></span>
            </button>

            <ul className={`navbar-links ${menuOpen ? 'open' : ''}`}>
                <li>
                    <Link to="/shop" onClick={closeMenu} className="navbar-icon" aria-label={t("nav.shop")} title={t("nav.shop")}>
                        <Icon><path d="M3 9l1.500-5h15L21 9M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v8h14v-8M10 20v-5h4v5" /></Icon>
                    </Link>
                </li>
                <li>
                    <Link to="/cart" onClick={closeMenu} className="navbar-icon" aria-label={t("nav.cart", { count: cartItems.length })} title={t("nav.cart", { count: cartItems.length })}>
                        <Icon><circle cx="9" cy="20" r="1.500" /><circle cx="18" cy="20" r="1.500" /><path d="M2 3h3l2.700 12h11.500L22 7H6" /></Icon>
                        {cartItems.length > 0 && <span className="navbar-badge" aria-hidden="true">{cartItems.length}</span>}
                    </Link>
                </li>
                {user ? (
                    <>
                      <li><Link to="/profile" onClick={closeMenu}>{t("nav.hi", { name: user.name })}</Link></li>
                      {user.role === "admin" && <li><Link to="/admin" onClick={closeMenu}>{t("nav.admin")}</Link></li>}
                      <li>
                        <button type="button" onClick={handleLogout} className="navbar-icon navbar-logout" aria-label={t("nav.logout")} title={t("nav.logout")}>
                            <Icon><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></Icon>
                        </button>
                      </li>
                    </>
                ) : (
                    <li>
                        <Link to="/login" onClick={closeMenu} className="navbar-icon" aria-label={t("nav.login")} title={t("nav.login")}>
                            <Icon><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Icon>
                        </Link>
                    </li>
                )}
                <li><LanguageToggle onChange={closeMenu} /></li>
            </ul>
        </nav>
        </>
    )
};

export default Navbar;