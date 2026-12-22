/* =========================================================
   SWEETIIS - ANGKA DI PROFIL ADMIN (admin-profile.html)
   Dihitung dari pesanan dan produk di database.
========================================================= */

(function (global) {
    "use strict";

    var summary = global.SweetiisStore.summarize(global.SweetiisStore.listOrders());
    var active = global.SweetiisCatalog.load().filter(function (p) { return p.status === "Active"; }).length;

    function show(id, value) {
        document.getElementById(id).textContent = value.toLocaleString("id-ID");
    }

    show("statNewOrders", summary.pendingVerification);
    show("statActiveProducts", active);
    show("statCompleted", summary.completed);
})(window);
