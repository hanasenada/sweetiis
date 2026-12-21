/* =========================================================
   SWEETIIS ADMIN - DETAIL PESANAN
   order-detail.html?id=<ID pesanan>
   Verifikasi / tolak bukti pembayaran (foto di payment-proof-store.js)
   dan bukti penerimaan (foto di receipt-store.js), ubah status,
   riwayat status.
   Logika stok & status ada di sweetiis-store.js.
========================================================= */

(function () {
    "use strict";

    var Catalog = window.SweetiisCatalog;
    var Store = window.SweetiisStore;
    var A = window.SweetiisAdmin;
    var $ = function (id) { return document.getElementById(id); };
    var esc = A.escapeHtml;

    var orderId = new URLSearchParams(location.search).get("id") || "";
    var order = null;

    function card(title, body, extraHead) {
        return '<section class="ad-card"><div class="ad-card-head"><h2>' + title + "</h2>" + (extraHead || "") +
               '</div><div class="ad-card-body">' + body + "</div></section>";
    }

    function customerCard() {
        return card("Informasi Customer",
            '<dl class="ad-dl">' +
                "<dt>Nama</dt><dd>" + esc(order.customer.name || "-") + "</dd>" +
                "<dt>Telepon</dt><dd>" + esc(order.customer.phone || "-") + "</dd>" +
                "<dt>Alamat</dt><dd>" + esc(order.customer.address || "-") + "</dd>" +
                "<dt>Tanggal pesan</dt><dd>" + esc(A.formatDateTime(order.createdAt)) + "</dd>" +
            "</dl>");
    }

    function itemsCard() {
        var rows = order.items.map(function (i) {
            return "<tr><td class=\"ad-cell-main\">" + esc(i.name) + "</td>" +
                   '<td class="is-num">' + A.formatRupiah(i.price) + "</td>" +
                   '<td class="is-num">' + i.qty + "</td>" +
                   '<td class="is-num">' + A.formatRupiah(i.subtotal) + "</td></tr>";
        }).join("");
        return card("Produk Dipesan",
            '<div class="ad-table-wrap"><table class="ad-table" style="min-width:480px"><thead><tr>' +
                '<th>Produk</th><th class="is-num">Harga Satuan</th><th class="is-num">Jumlah</th><th class="is-num">Subtotal</th>' +
            "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
            '<div class="ad-totals">' +
                "<div><span>Subtotal</span><span>" + A.formatRupiah(order.subtotal) + "</span></div>" +
                "<div><span>Ongkir</span><span>" + A.formatRupiah(order.shippingFee) + "</span></div>" +
                '<div class="is-grand"><span>Total</span><span>' + A.formatRupiah(order.total) + "</span></div>" +
            "</div>");
    }

    function historyCard() {
        var items = order.history.slice().reverse().map(function (h) {
            var label = h.from && h.from !== h.to
                ? (Store.ORDER_STATUS[h.from] || h.from) + " → " + (Store.ORDER_STATUS[h.to] || h.to)
                : (Store.ORDER_STATUS[h.to] || h.to);
            return "<li><span class=\"ad-timeline-time\">" + esc(A.formatDateTime(h.at)) + " · " + esc(h.by || "-") + "</span>" +
                   "<strong>" + esc(label) + "</strong>" +
                   (h.note ? '<span class="ad-timeline-note">' + esc(h.note) + "</span>" : "") + "</li>";
        }).join("");
        return card("Riwayat Status", '<ul class="ad-timeline">' + items + "</ul>");
    }

    // Semua bukti pembayaran (order.payments), terbaru di atas. Foto dimuat loadPhotos().
    function paymentProofs(list) {
        return list.slice().reverse().map(function (x) {
            return '<div class="ad-receipt">' +
                '<img class="ad-proof-thumb" data-payment="' + esc(x.id) + '" alt="Foto bukti pembayaran" title="Klik untuk memperbesar" hidden>' +
                '<p class="ad-help" data-payment-state="' + esc(x.id) + '">Memuat foto...</p>' +
                '<dl class="ad-dl" style="margin-top:12px">' +
                    "<dt>Status</dt><dd>" + A.paymentBadge(x.status, order.status) + "</dd>" +
                    "<dt>Metode</dt><dd>" + esc(x.method) + "</dd>" +
                    "<dt>Dikirim</dt><dd>" + esc(A.formatDateTime(x.submittedAt)) + "</dd>" +
                    (x.verifiedAt ? "<dt>Disetujui</dt><dd>" + esc(x.verifiedBy) + " · " + esc(A.formatDateTime(x.verifiedAt)) + "</dd>" : "") +
                    (x.rejectedAt ? "<dt>Ditolak</dt><dd>" + esc(x.rejectedBy) + " · " + esc(A.formatDateTime(x.rejectedAt)) + "</dd>" : "") +
                    (x.rejectReason ? "<dt>Alasan</dt><dd>" + esc(x.rejectReason) + "</dd>" : "") +
                "</dl></div>";
        }).join("");
    }

    function paymentCard() {
        var p = order.payment;
        var list = Store.paymentsOf(order);
        // Pesanan lama: satu bukti tersimpan langsung di order.payment.proof
        var proof = list.length ? paymentProofs(list) : p.proof
            ? '<img src="' + esc(p.proof) + '" class="ad-proof-thumb" id="proofThumb" alt="Bukti pembayaran" title="Klik untuk memperbesar">' +
              '<button type="button" class="pr-btn-outline ad-btn-sm ad-btn-block" id="viewProofBtn" style="margin-top:10px">Lihat Bukti</button>'
            : '<p class="ad-help">' + (p.proofName ? esc(p.proofName) : "Tidak ada bukti pembayaran yang diunggah.") + "</p>";

        var info = "";
        if (list.length) {
            // Waktu & alasan sudah tampil per bukti di atas
            if (p.status === "Rejected" && order.status === "Waiting Payment") {
                info = '<p class="ad-help" style="margin-top:12px">Menunggu Customer mengirim bukti pembayaran baru.</p>';
            }
        } else if (p.status === "Verified") {
            info = '<p class="ad-help" style="margin-top:12px">Diverifikasi oleh ' + esc(p.verifiedBy) + " · " +
                   esc(A.formatDateTime(p.verifiedAt)) + "</p>";
        } else if (p.status === "Rejected") {
            info = '<div class="ad-note is-danger" style="margin:12px 0 0"><span><strong>Ditolak:</strong> ' + esc(p.rejectReason) +
                   "<br>" + esc(p.rejectedBy) + " · " + esc(A.formatDateTime(p.rejectedAt)) + "</span></div>";
        }

        var actions = "";
        if (p.status === "Pending" && order.status === "Waiting Payment" && (list.length || p.proof)) {
            var problems = Store.checkOrderStock(order);
            actions = (problems.length
                    ? '<div class="ad-note is-warn" style="margin:14px 0 0"><span><strong>Stok tidak mencukupi:</strong> ' +
                      esc(problems.join("; ")) + ". Tambah stok di Manage Inventory sebelum verifikasi.</span></div>"
                    : "") +
                '<div class="ad-actions" style="margin-top:14px">' +
                    // Bukti baru: aktif setelah fotonya tampil, pembayaran tidak disetujui tanpa dilihat
                    '<button type="button" class="pr-btn-primary ad-btn-sm" id="verifyBtn"' +
                        (problems.length || list.length ? " disabled" : "") + (problems.length ? ' data-no-stock="1"' : "") +
                        ">Verifikasi Pembayaran</button>" +
                    '<button type="button" class="pr-btn-outline ad-btn-sm ad-btn-danger" id="rejectBtn">Tolak</button>' +
                "</div>";
        }

        return card("Pembayaran",
            '<dl class="ad-dl">' +
                "<dt>Metode</dt><dd>" + esc(p.method || "-") + "</dd>" +
                "<dt>Jumlah</dt><dd><strong>" + A.formatRupiah(p.amount) + "</strong></dd>" +
                "<dt>Status</dt><dd>" + A.paymentBadge(p.status, order.status) + "</dd>" +
                "<dt>Dikirim</dt><dd>" + esc(A.formatDateTime(p.submittedAt)) + "</dd>" +
            "</dl>" +
            '<p class="pr-label" style="margin:16px 0 8px">Bukti Pembayaran' + (list.length > 1 ? " (" + list.length + " bukti)" : "") + "</p>" +
            proof + info + actions);
    }

    function shippingCard() {
        var s = order.shipping;
        return card("Pengiriman",
            '<dl class="ad-dl">' +
                "<dt>Alamat</dt><dd>" + esc(s.address || "-") + "</dd>" +
                "<dt>Status</dt><dd>" + A.badge(Store.SHIPPING_STATUS[s.status] || s.status,
                    s.status === "Delivered" ? "ok" : s.status === "Shipped" ? "maroon" : "muted") + "</dd>" +
                (s.shippedAt ? "<dt>Dikirim</dt><dd>" + esc(A.formatDateTime(s.shippedAt)) + "</dd>" : "") +
                (s.deliveredAt ? "<dt>Diterima</dt><dd>" + esc(A.formatDateTime(s.deliveredAt)) + "</dd>" : "") +
            "</dl>");
    }

    // Semua bukti penerimaan, terbaru di atas. Foto dimuat loadReceiptPhotos().
    function receiptCard() {
        var receipts = Store.receiptsOf(order).slice().reverse();
        if (!receipts.length) {
            return order.status === "Shipped"
                ? card("Bukti Penerimaan", '<p class="ad-help">Customer belum mengirim foto bukti penerimaan.</p>') : "";
        }
        return card("Bukti Penerimaan", receipts.map(function (r) {
            return '<div class="ad-receipt">' +
                '<img class="ad-proof-thumb" data-receipt="' + esc(r.id) + '" alt="Foto bukti penerimaan" title="Klik untuk memperbesar" hidden>' +
                '<p class="ad-help" data-receipt-state="' + esc(r.id) + '">Memuat foto...</p>' +
                '<dl class="ad-dl" style="margin-top:12px">' +
                    "<dt>Status</dt><dd>" + A.receiptBadge(r.status) + "</dd>" +
                    "<dt>Dikirim</dt><dd>" + esc(A.formatDateTime(r.uploadedAt)) + "</dd>" +
                    (r.verifiedAt ? "<dt>Diperiksa</dt><dd>" + esc(r.verifiedBy) + " · " + esc(A.formatDateTime(r.verifiedAt)) + "</dd>" : "") +
                    (r.rejectReason ? "<dt>Alasan</dt><dd>" + esc(r.rejectReason) + "</dd>" : "") +
                "</dl>" +
                (r.status === "Pending" && order.status === "Shipped"
                    ? '<div class="ad-actions" style="margin-top:14px">' +
                          // Aktif setelah fotonya tampil: bukti tidak disetujui tanpa dilihat
                          '<button type="button" class="pr-btn-primary ad-btn-sm" id="approveReceiptBtn" disabled>Setujui Bukti</button>' +
                          '<button type="button" class="pr-btn-outline ad-btn-sm ad-btn-danger" id="rejectReceiptBtn">Tolak</button></div>'
                    : "") +
            "</div>";
        }).join(""));
    }

    function statusCard() {
        var next = Store.NEXT_STATUS[order.status] || [];
        var body;
        if (order.status === "Shipped") {
            // Tidak ada perubahan manual: pesanan selesai lewat persetujuan bukti
            body = '<p class="ad-help">' + (Store.findReceipt(order, "Pending")
                ? "Periksa bukti penerimaan di atas. Pesanan selesai setelah bukti disetujui."
                : "Pesanan tetap Dikirim sampai Customer mengirim bukti penerimaan dan Admin menyetujuinya.") + "</p>";
        } else if (!next.length) {
            body = '<p class="ad-help">' + (order.status === "Completed" ? "Pesanan sudah selesai." : "Pesanan sudah dibatalkan.") +
                   " Status tidak dapat diubah lagi.</p>";
        } else {
            var hint = order.status === "Waiting Payment"
                ? "Status Diproses dicapai melalui verifikasi pembayaran."
                : (order.stock.deducted && next.indexOf("Cancelled") > -1
                    ? "Membatalkan pesanan ini akan mengembalikan stok yang sudah dikurangi." : "");
            body = '<div class="pr-field"><label class="pr-label" for="nextStatus">Status baru</label>' +
                       '<select id="nextStatus">' + next.map(function (s) {
                           return '<option value="' + s + '">' + esc(Store.ORDER_STATUS[s]) + "</option>";
                       }).join("") + "</select></div>" +
                   '<div class="pr-field"><label class="pr-label" for="statusNote">Catatan (opsional)</label>' +
                       '<textarea id="statusNote" rows="2" maxlength="160" placeholder="Contoh: Dikirim via kurir toko"></textarea></div>' +
                   (hint ? '<p class="ad-help" style="margin-bottom:12px">' + esc(hint) + "</p>" : "") +
                   '<button type="button" class="pr-btn-primary ad-btn-block" id="saveStatusBtn">Simpan Status</button>';
        }
        return card("Ubah Status Pesanan", body);
    }

    function render() {
        order = orderId ? Store.getOrder(orderId) : null;
        if (!order) {
            $("orderHeading").textContent = orderId ? "Pesanan " + orderId + " tidak ditemukan." : "Tidak ada pesanan yang dipilih.";
            $("orderDetail").innerHTML = '<section class="ad-card"><div class="ad-empty"><strong>Pesanan tidak ditemukan</strong>' +
                'Kembali ke <a class="ad-link" href="orders.html">daftar pesanan</a>.</div></section>';
            return;
        }
        document.title = "Pesanan " + order.id + " - Sweetiis Admin";
        $("orderHeading").innerHTML = "<strong>" + esc(order.id) + "</strong> &nbsp;" + A.orderBadge(order.status) + " " +
                                      A.paymentBadge(order.payment.status, order.status);
        $("orderDetail").innerHTML =
            '<div class="ad-grid">' +
                '<div class="ad-col">' + customerCard() + itemsCard() + historyCard() + "</div>" +
                '<div class="ad-col">' + paymentCard() + shippingCard() + receiptCard() + statusCard() + "</div>" +
            "</div>";
        bindActions();
        loadPhotos();
    }

    var photoUrls = []; // URL foto dari tampilan sebelumnya, dilepas saat dirender ulang

    // Foto bukti pembayaran dan bukti penerimaan dari dua penyimpanan terpisah
    function loadPhotos() {
        photoUrls.forEach(function (u) { URL.revokeObjectURL(u); });
        photoUrls = [];
        Store.paymentsOf(order).forEach(function (x) {
            loadPhoto(window.SweetiisPaymentProofs, x.imageKey, "payment", x.id, function () {
                var verify = $("verifyBtn");
                if (x.status === "Pending" && verify && !verify.getAttribute("data-no-stock")) verify.disabled = false;
            }, "Bukti Pembayaran", (x.fileName ? x.fileName + " · " : "") + x.method + " · " + A.formatRupiah(x.amount) +
               " · " + A.formatDateTime(x.submittedAt));
        });
        Store.receiptsOf(order).forEach(function (r) {
            loadPhoto(window.SweetiisReceipts, r.imageKey, "receipt", r.id, function () {
                if (r.status === "Pending" && $("approveReceiptBtn")) $("approveReceiptBtn").disabled = false;
            }, "Bukti Penerimaan", (r.fileName ? r.fileName + " · " : "") + A.formatDateTime(r.uploadedAt));
        });
    }

    function loadPhoto(photos, key, kind, id, onShown, title, caption) {
        var img = document.querySelector("[data-" + kind + '="' + id + '"]');
        var state = document.querySelector("[data-" + kind + '-state="' + id + '"]');
        if (!photos) { state.textContent = "Penyimpanan foto gagal dimuat."; return; }
        photos.load(key).then(function (blob) {
            if (!document.body.contains(img)) return; // sudah dirender ulang
            if (!blob) { state.textContent = "Foto tidak ditemukan di browser ini."; return; }
            img.onload = function () {
                state.hidden = true;
                onShown();
            };
            img.src = URL.createObjectURL(blob);
            photoUrls.push(img.src);
            img.hidden = false;
            img.addEventListener("click", function () { showProof(title, img.src, caption); });
        }).catch(function () {
            state.textContent = "Foto gagal dimuat dari penyimpanan browser.";
        });
    }

    /* ---------------- Aksi ---------------- */

    var verifyModal = $("verifyModal"), rejectModal = $("rejectModal"), proofModal = $("proofModal"),
        receiptRejectModal = $("receiptRejectModal");
    [verifyModal, rejectModal, proofModal, receiptRejectModal].forEach(A.bindModal);

    function after(result, title, message) {
        if (!result.ok) { A.toast("Gagal", result.error, "error"); return false; }
        render();
        A.refreshSidebar();
        A.toast(title, message);
        return true;
    }

    function openVerify() {
        var products = Catalog.load();
        var map = {};
        order.items.forEach(function (i) {
            var key = i.productId || i.name;
            if (!map[key]) map[key] = { name: i.name, qty: 0, id: i.productId };
            map[key].qty += i.qty;
        });
        $("verifyStockBody").innerHTML = Object.keys(map).map(function (k) {
            var row = map[k];
            var p = products.filter(function (x) { return x.id === row.id; })[0];
            var stock = p ? Store.stockOf(p) : 0;
            var left = stock - row.qty;
            return "<tr><td>" + esc(row.name) + '</td><td class="is-num">' + row.qty + '</td><td class="is-num">' +
                   (p ? stock : "-") + '</td><td class="is-num ' + (left < 0 || !p ? "ad-qty-out" : "") + '">' +
                   (p ? left : "tidak ada") + "</td></tr>";
        }).join("");
        $("verifyError").textContent = "";
        A.openModal(verifyModal, $("confirmVerifyBtn"));
    }

    $("confirmVerifyBtn").addEventListener("click", function () {
        var result = Store.verifyPayment(order.id);
        if (!result.ok) { $("verifyError").textContent = result.error; return; }
        A.closeModal(verifyModal);
        after(result, "Pembayaran terverifikasi", "Stok dikurangi dan pesanan diproses.");
    });

    $("confirmRejectBtn").addEventListener("click", function () {
        var reason = $("rejectReason").value.trim();
        if (!reason) { $("rejectError").textContent = "Alasan penolakan wajib diisi."; $("rejectReason").focus(); return; }
        var result = Store.rejectPayment(order.id, reason);
        if (!result.ok) { $("rejectError").textContent = result.error; return; }
        A.closeModal(rejectModal);
        after(result, "Pembayaran ditolak", "Stok tidak berubah.");
    });

    function showProof(title, src, caption) {
        $("proofTitle").textContent = title;
        $("proofFull").alt = title;
        $("proofFull").src = src;
        $("proofCaption").textContent = caption;
        A.openModal(proofModal);
    }

    function openProof() {
        showProof("Bukti Pembayaran", order.payment.proof,
                  (order.payment.proofName || "") + " · " + order.payment.method + " · " + A.formatRupiah(order.payment.amount));
    }

    // Bukti yang sedang ditinjau, agar keputusan tidak jatuh ke bukti lain
    var reviewingId = "";

    $("confirmReceiptRejectBtn").addEventListener("click", function () {
        var result = Store.rejectReceipt(order.id, reviewingId, $("receiptRejectReason").value);
        if (!result.ok) { $("receiptRejectError").textContent = result.error; return; }
        A.closeModal(receiptRejectModal);
        after(result, "Bukti ditolak", "Customer dapat mengirim foto baru.");
    });

    function bindReceiptActions() {
        var pending = Store.findReceipt(order, "Pending");
        var approve = $("approveReceiptBtn"), reject = $("rejectReceiptBtn");
        if (approve) approve.addEventListener("click", function () {
            if (!confirm("Setujui bukti penerimaan " + order.id + "? Pesanan menjadi Selesai dan tidak dapat diubah lagi.")) return;
            after(Store.approveReceipt(order.id, pending.id), "Bukti disetujui", "Pesanan " + order.id + " selesai.");
        });
        if (reject) reject.addEventListener("click", function () {
            reviewingId = pending.id;
            $("receiptRejectReason").value = ""; $("receiptRejectError").textContent = "";
            A.openModal(receiptRejectModal, $("receiptRejectReason"));
        });
    }

    function bindActions() {
        bindReceiptActions();
        var v = $("verifyBtn"), r = $("rejectBtn"), s = $("saveStatusBtn");
        if (v) v.addEventListener("click", openVerify);
        if (r) r.addEventListener("click", function () {
            $("rejectReason").value = ""; $("rejectError").textContent = "";
            A.openModal(rejectModal, $("rejectReason"));
        });
        if ($("viewProofBtn")) $("viewProofBtn").addEventListener("click", openProof);
        if ($("proofThumb")) $("proofThumb").addEventListener("click", openProof);
        if (s) s.addEventListener("click", function () {
            var next = $("nextStatus").value;
            if (next === "Cancelled" && !confirm("Batalkan pesanan " + order.id + "?" +
                (order.stock.deducted ? " Stok akan dikembalikan." : ""))) return;
            var result = Store.updateStatus(order.id, next, null, $("statusNote").value);
            after(result, "Status diperbarui", order.id + ": " + Store.ORDER_STATUS[next]);
        });
    }

    window.addEventListener("storage", function (e) {
        if (e.key === Store.ORDERS_KEY || e.key === Catalog.STORAGE_KEY) render();
    });

    render();
})();
