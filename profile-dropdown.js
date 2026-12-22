/* =========================================================
   SWEETIIS - DROPDOWN PROFIL DI NAVBAR
   - Klik ikon profil: menu Profile / Log Out muncul.
     (Buka/tutup ditangani oleh <details> sendiri.)
   - Klik di luar menu atau tekan Esc: menu tertutup.
   - Log Out: sesi Customer diakhiri, lalu ke signin.html.
========================================================= */
(function () {
    "use strict";

    function logoutCustomer() {
        if (window.SweetiisCustomer && typeof window.SweetiisCustomer.logout === "function") {
            window.SweetiisCustomer.logout();
            return;
        }
        // Halaman tanpa customer-session.js: akhiri sesi di server, lalu
        // hapus data yang sama di browser
        try {
            var request = new XMLHttpRequest();
            request.open("POST", "/api/customer/logout", false);
            request.send();
        } catch (e) { /* abaikan */ }
        try { localStorage.removeItem("sweetiisCustomerSession"); } catch (e) { /* abaikan */ }
        try {
            sessionStorage.removeItem("sweetiisCheckoutDraft");
            sessionStorage.removeItem("sweetiisCheckoutArea");
            sessionStorage.removeItem("sweetiisCheckoutOwner");
        } catch (e) { /* abaikan */ }
    }

    document.querySelectorAll(".profile-dropdown").forEach(function (dropdown) {

        document.addEventListener("click", function (event) {
            if (dropdown.open && !dropdown.contains(event.target)) {
                dropdown.open = false;
            }
        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && dropdown.open) {
                dropdown.open = false;
                dropdown.querySelector("summary").focus();
            }
        });

        var logoutLink = dropdown.querySelector(".logout-link");
        if (logoutLink) {
            logoutLink.addEventListener("click", logoutCustomer);
        }
    });
})();
