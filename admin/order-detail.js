/* =========================================================
   SWEETIIS ADMIN - DETAIL PESANAN (TAHAP 6: DATA BACKEND)
   order-detail.html?id=<ID pesanan atau #SWT-xxxxxx>

   Endpoint:
     GET  /api/admin/pesanan/<id>                     detail lengkap + riwayat
     GET  /api/admin/produk/<id>                      stok fisik (pratinjau verifikasi)
     POST /api/admin/pembayaran/<id>/verifikasi       Waiting Payment -> Processing (stok dipotong)
     POST /api/admin/pembayaran/<id>/tolak            {"alasan"} wajib
     POST /api/admin/pengiriman/<id>/kirim            Processing -> Shipped (+ resi, kurir)
     PATCH /api/admin/pengiriman/<id>                 isi/koreksi resi atau kurir (Shipped)
     POST /api/admin/bukti-penerimaan/<id>/setujui    Shipped -> Delivered + Completed
     POST /api/admin/bukti-penerimaan/<id>/tolak      {"alasan"} wajib
     POST /api/admin/pesanan/<id>/batal               {"alasan"} wajib

   Status TIDAK pernah dikirim dari browser: setiap tombol memanggil
   aksi bisnis, dan backend memeriksa urutan status serta mengunci
   baris pesanan. Aksi yang sudah dilakukan Admin lain ditolak 409;
   halaman lalu memuat ulang data terbaru.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var el = A.el;
    var $ = function (id) { return document.getElementById(id); };

    var orderId = Api.parseOrderNumber(new URLSearchParams(location.search).get("id"));
    var order = null;
    var me = null;
    var loadNo = 0;

    var ACTIVITY_STATUS = {
        "Pesanan": A.ORDER_STATUS,
        "Pembayaran": A.PAYMENT_STATUS,
        "Pengiriman": A.SHIPPING_STATUS,
        "Bukti Penerimaan": A.RECEIPT_STATUS
    };

    /* ---------------- Komponen ---------------- */

    function card(title, body, id) {
        return el("section", { className: "ad-card", id: id || null }, [
            el("div", { className: "ad-card-head" }, el("h2", { text: title })),
            el("div", { className: "ad-card-body" }, body)
        ]);
    }

    function dl(rows) {
        var list = el("dl", { className: "ad-dl" });
        rows.forEach(function (r) {
            if (!r) return;
            list.appendChild(el("dt", { text: r[0] }));
            list.appendChild(el("dd", null, r[1] == null || r[1] === "" ? "-" : r[1]));
        });
        return list;
    }

    function help(text, style) { return el("p", { className: "ad-help", text: text, style: style || null }); }

    function note(text, variant) {
        return el("div", { className: "ad-note" + (variant ? " is-" + variant : ""), style: "margin:12px 0 0" }, el("span", { text: text }));
    }

    function adminName(id) {
        if (me && me.admin_id === id && me.nama) return me.nama;
        return "Admin #" + id;
    }

    function actor(r) {
        if (r.pelaku === "Admin") return r.admin_id ? adminName(r.admin_id) : "Admin";
        return r.pelaku || "-";
    }

    /* ---------------- Kartu ---------------- */

    function customerCard() {
        var c = order.customer || {};
        return card("Informasi Customer", dl([
            ["Nama", c.nama], ["Email", c.email], ["Telepon", c.no_telepon],
            ["Tanggal pesan", A.formatDateTime(order.tanggal_pesanan)]
        ]));
    }

    function itemsCard() {
        var tbody = el("tbody");
        order.items.forEach(function (i) {
            tbody.appendChild(el("tr", null, [
                el("td", { className: "ad-cell-main", text: i.nama_produk }),
                el("td", { className: "is-num", text: A.formatRupiah(i.harga_satuan) }),
                el("td", { className: "is-num", text: A.formatNumber(i.jumlah) }),
                el("td", { className: "is-num", text: A.formatRupiah(i.subtotal) })
            ]));
        });
        return card("Produk Dipesan", [
            el("div", { className: "ad-table-wrap" }, el("table", { className: "ad-table", style: "min-width:480px" }, [
                el("thead", null, el("tr", null, [
                    el("th", { text: "Produk" }), el("th", { className: "is-num", text: "Harga Satuan" }),
                    el("th", { className: "is-num", text: "Jumlah" }), el("th", { className: "is-num", text: "Subtotal" })
                ])),
                tbody
            ])),
            el("div", { className: "ad-totals" }, [
                el("div", null, [el("span", { text: "Subtotal" }), el("span", { text: A.formatRupiah(order.subtotal_produk) })]),
                el("div", null, [el("span", { text: "Ongkir" }), el("span", { text: A.formatRupiah(order.biaya_pengiriman) })]),
                el("div", { className: "is-grand" }, [el("span", { text: "Total" }), el("span", { text: A.formatRupiah(order.total_harga) })])
            ])
        ]);
    }

    function historyCard() {
        var list = order.riwayat.slice().sort(function (a, b) {
            return (a.waktu_perubahan < b.waktu_perubahan ? -1 : a.waktu_perubahan > b.waktu_perubahan ? 1 : 0) ||
                   a.riwayat_id - b.riwayat_id;
        }).reverse();
        if (!list.length) return card("Riwayat Status", help("Belum ada riwayat."));
        var ul = el("ul", { className: "ad-timeline" });
        list.forEach(function (r) {
            var map = ACTIVITY_STATUS[r.jenis_aktivitas] || {};
            var to = map[r.status_baru] || r.status_baru;
            var label = r.jenis_aktivitas + ": " + (r.status_sebelumnya && r.status_sebelumnya !== r.status_baru
                ? (map[r.status_sebelumnya] || r.status_sebelumnya) + " \u2192 " + to : to);
            ul.appendChild(el("li", null, [
                el("span", { className: "ad-timeline-time", text: A.formatDateTime(r.waktu_perubahan) + " · " + actor(r) }),
                el("strong", { text: label }),
                r.keterangan ? el("span", { className: "ad-timeline-note", text: r.keterangan }) : null
            ]));
        });
        return card("Riwayat Status", ul);
    }

    // Foto bukti dari endpoint Admin (diperiksa hak aksesnya oleh server)
    function proofImage(url, title, caption, onShown) {
        var state = help("Memuat foto...");
        var img = el("img", { className: "ad-proof-thumb", alt: title, title: "Klik untuk memperbesar", hidden: true });
        img.addEventListener("load", function () {
            state.hidden = true;
            img.hidden = false;
            if (onShown) onShown();
        });
        img.addEventListener("error", function () { state.textContent = "Foto gagal dimuat dari server."; });
        img.addEventListener("click", function () { showProof(title, img.src, caption); });
        img.src = (Api && Api.url(url)) || url; // alamat backend jika dibuka lewat Live Server
        return [img, state];
    }

    function paymentCard() {
        var list = order.pembayaran.slice().reverse(); // terbaru di atas
        var body = [];
        var latest = list[0];
        body.push(dl([
            ["Total tagihan", el("strong", { text: A.formatRupiah(order.total_harga) })],
            ["Status", A.paymentBadge(order.status_pembayaran, order.status_pesanan)],
            order.status_pesanan === "Waiting Payment" && order.batas_pembayaran
                ? ["Batas bayar", A.formatDateTime(order.batas_pembayaran) + (order.kedaluwarsa ? " (terlewati)" : "")] : null
        ]));
        body.push(el("p", { className: "pr-label", style: "margin:16px 0 8px",
                            text: "Bukti Pembayaran" + (list.length > 1 ? " (" + list.length + " bukti)" : "") }));
        if (!list.length) body.push(help("Customer belum mengunggah bukti pembayaran."));

        list.forEach(function (p) {
            var pending = p.status_pembayaran === "Pending" && order.status_pesanan === "Waiting Payment";
            var caption = (p.nama_file ? p.nama_file + " · " : "") + p.metode_pembayaran + " · " +
                          A.formatRupiah(p.jumlah_bayar) + " · " + A.formatDateTime(p.tanggal_pembayaran);
            var verifyBtn = null;
            if (pending) verifyBtn = el("button", { type: "button", className: "pr-btn-primary ad-btn-sm", id: "verifyBtn",
                                                    disabled: true, text: "Verifikasi Pembayaran",
                                                    title: "Aktif setelah foto bukti tampil" });
            var box = el("div", { className: "ad-receipt" }, proofImage(p.url_bukti, "Bukti Pembayaran", caption,
                function () { if (verifyBtn) verifyBtn.disabled = false; }));
            box.appendChild(el("div", { style: "margin-top:12px" }, dl([
                ["Status", A.paymentBadge(p.status_pembayaran, order.status_pesanan)],
                ["Metode", p.metode_pembayaran],
                ["Jumlah", A.formatRupiah(p.jumlah_bayar)],
                ["Dikirim", A.formatDateTime(p.tanggal_pembayaran)],
                p.waktu_verifikasi ? [p.status_pembayaran === "Rejected" ? "Ditolak" : "Diverifikasi",
                                      (p.admin_id ? adminName(p.admin_id) + " · " : "") + A.formatDateTime(p.waktu_verifikasi)] : null,
                p.alasan_penolakan ? ["Alasan", p.alasan_penolakan] : null
            ])));
            if (pending) {
                if (Number(p.jumlah_bayar) !== Number(order.total_harga)) {
                    box.appendChild(note("Nominal yang dilaporkan (" + A.formatRupiah(p.jumlah_bayar) +
                                         ") berbeda dari total tagihan (" + A.formatRupiah(order.total_harga) + ").", "warn"));
                }
                box.appendChild(el("div", { className: "ad-actions", style: "margin-top:14px" }, [
                    verifyBtn,
                    el("button", { type: "button", className: "pr-btn-outline ad-btn-sm ad-btn-danger", text: "Tolak",
                                   on: { click: function () { openReject(p); } } })
                ]));
                verifyBtn.addEventListener("click", function () { openVerify(p); });
            }
            body.push(box);
        });

        if (latest && latest.status_pembayaran === "Rejected" && order.status_pesanan === "Waiting Payment") {
            body.push(help("Menunggu Customer mengirim bukti pembayaran baru.", "margin-top:12px"));
        }
        return card("Pembayaran", body);
    }

    function shippingCard() {
        var s = order.pengiriman;
        if (!s) return card("Pengiriman", help("Data pengiriman tidak ditemukan."));
        var body = [dl([
            ["Penerima", s.nama_penerima],
            ["Telepon", s.no_telepon_penerima],
            ["Alamat", s.alamat_pengiriman],
            ["Wilayah", s.nama_wilayah],
            ["Ongkos kirim", A.formatRupiah(s.biaya_pengiriman)],
            ["Status", A.shippingBadge(s.status_pengiriman)],
            ["Nomor resi", s.nomor_resi ? el("code", { text: s.nomor_resi }) : "Belum ada"],
            s.tanggal_pengiriman ? ["Dikirim", A.formatDateTime(s.tanggal_pengiriman)] : null,
            s.tanggal_diterima ? ["Diterima", A.formatDateTime(s.tanggal_diterima)] : null
        ])];
        if (order.dapat_dikirim) {
            body.push(el("div", { className: "ad-actions", style: "margin-top:14px" }, el("button", {
                type: "button", className: "pr-btn-primary ad-btn-sm", id: "shipBtn", text: "Tandai Dikirim",
                on: { click: function () { openShip("kirim"); } }
            })));
        } else if (s.status_pengiriman === "Shipped" && order.status_pesanan === "Shipped") {
            body.push(el("div", { className: "ad-actions", style: "margin-top:14px" }, el("button", {
                type: "button", className: "pr-btn-outline ad-btn-sm", id: "editShipBtn", text: "Perbarui Resi / Kurir",
                on: { click: function () { openShip("ubah"); } }
            })));
        } else if (order.status_pesanan === "Waiting Payment") {
            body.push(help("Pesanan dapat dikirim setelah pembayaran diverifikasi.", "margin-top:12px"));
        }
        body.push(help("Data penerima adalah salinan saat checkout dan tidak dapat diubah.", "margin-top:12px"));
        return card("Pengiriman", body);
    }

    function receiptCard() {
        var list = order.bukti_penerimaan.slice().reverse();
        if (!list.length) {
            return order.status_pesanan === "Shipped"
                ? card("Bukti Penerimaan", help("Customer belum mengirim foto bukti penerimaan.")) : null;
        }
        var body = [];
        list.forEach(function (r) {
            var pending = r.status_bukti === "Pending" && order.status_pesanan === "Shipped";
            var approve = null;
            if (pending) approve = el("button", { type: "button", className: "pr-btn-primary ad-btn-sm", id: "approveReceiptBtn",
                                                  disabled: true, text: "Setujui Bukti", title: "Aktif setelah foto tampil" });
            var box = el("div", { className: "ad-receipt" }, proofImage(r.url_foto, "Bukti Penerimaan",
                (r.nama_file ? r.nama_file + " · " : "") + A.formatDateTime(r.tanggal_upload),
                function () { if (approve) approve.disabled = false; }));
            box.appendChild(el("div", { style: "margin-top:12px" }, dl([
                ["Status", A.receiptBadge(r.status_bukti)],
                ["Dikirim", A.formatDateTime(r.tanggal_upload)],
                r.waktu_verifikasi ? ["Diperiksa", (r.admin_id ? adminName(r.admin_id) + " · " : "") + A.formatDateTime(r.waktu_verifikasi)] : null,
                r.alasan_penolakan ? ["Alasan", r.alasan_penolakan] : null
            ])));
            if (pending) {
                approve.addEventListener("click", function () { approveReceipt(r, approve); });
                box.appendChild(el("div", { className: "ad-actions", style: "margin-top:14px" }, [
                    approve,
                    el("button", { type: "button", className: "pr-btn-outline ad-btn-sm ad-btn-danger", id: "rejectReceiptBtn",
                                   text: "Tolak", on: { click: function () { openReceiptReject(r); } } })
                ]));
            }
            body.push(box);
        });
        return card("Bukti Penerimaan", body);
    }

    function statusCard() {
        var st = order.status_pesanan;
        var text = {
            "Waiting Payment": "Status menjadi Diproses setelah pembayaran diverifikasi.",
            "Processing": "Pembayaran terverifikasi. Tandai pesanan dikirim di kartu Pengiriman.",
            "Shipped": order.status_bukti_penerimaan === "Pending"
                ? "Periksa bukti penerimaan. Pesanan selesai setelah bukti disetujui."
                : "Pesanan tetap Dikirim sampai Customer mengirim bukti penerimaan dan Admin menyetujuinya.",
            "Completed": "Pesanan sudah selesai. Status tidak dapat diubah lagi.",
            "Cancelled": "Pesanan sudah dibatalkan. Status tidak dapat diubah lagi."
        }[st] || "";
        var body = [help(text)];
        if (order.dapat_dibatalkan) {
            var pending = order.pembayaran.some(function (p) { return p.status_pembayaran === "Pending"; });
            body.push(el("button", {
                type: "button", className: "pr-btn-outline ad-btn-block ad-btn-danger", id: "cancelOrderBtn",
                style: "margin-top:14px", text: "Batalkan Pesanan", disabled: pending,
                title: pending ? "Verifikasi atau tolak bukti pembayaran terlebih dahulu" : "",
                on: { click: openCancel }
            }));
            if (pending) body.push(help("Bukti pembayaran yang menunggu harus diverifikasi atau ditolak sebelum pesanan dapat dibatalkan.",
                                        "margin-top:8px"));
        }
        return card("Status Pesanan", body);
    }

    /* ---------------- Render & muat ---------------- */

    function render() {
        document.title = "Pesanan " + A.orderNo(order.pesanan_id) + " - Sweetiis Admin";
        var heading = A.clear($("orderHeading"));
        A.append(heading, [el("strong", { text: A.orderNo(order.pesanan_id) }), " \u00a0",
                           A.orderBadge(order.status_pesanan), " ", A.paymentBadge(order.status_pembayaran, order.status_pesanan)]);
        var box = A.clear($("orderDetail"));
        box.appendChild(el("div", { className: "ad-grid" }, [
            el("div", { className: "ad-col" }, [customerCard(), itemsCard(), historyCard()]),
            el("div", { className: "ad-col" }, [paymentCard(), shippingCard(), receiptCard(), statusCard()])
        ]));
    }

    function notFound(text) {
        $("orderHeading").textContent = text;
        var box = A.clear($("orderDetail"));
        box.appendChild(el("section", { className: "ad-card" }, el("div", { className: "ad-empty" }, [
            el("strong", { text: "Pesanan tidak ditemukan" }), "Kembali ke ",
            el("a", { className: "ad-link", href: "orders.html", text: "daftar pesanan" }), "."
        ])));
    }

    function load() {
        if (!orderId) { notFound("Tidak ada pesanan yang dipilih."); return Promise.resolve(); }
        var no = ++loadNo;
        return Api.get("/api/admin/pesanan/" + orderId).then(function (res) {
            if (no !== loadNo) return;
            if (res.ok) { order = res.data; render(); return; }
            if (res.status === 401) return;
            if (res.status === 404) { notFound("Pesanan " + A.orderNo(orderId) + " tidak ditemukan."); return; }
            $("orderHeading").textContent = "Pesanan gagal dimuat.";
            var box = A.clear($("orderDetail"));
            var section = el("section", { className: "ad-card" });
            box.appendChild(section);
            A.blockMessage(section, "Data gagal dimuat", A.errorText(res), load);
        });
    }

    // Hasil aksi: sukses -> muat ulang; 409 (sudah diproses Admin lain/status berubah) -> muat ulang + pesan
    function afterAction(res, title, message, errorBox) {
        if (res.ok) {
            A.toast(title, message || res.message);
            A.refreshSidebar();
            load();
            return true;
        }
        if (res.status === 401) return false;
        if (res.status === 409 || res.status === 404) {
            A.toast("Tidak dapat diproses", A.errorText(res), "error");
            load();
            return true; // modal ditutup: data di layar sudah tidak berlaku
        }
        var msg = A.errorText(res);
        var errs = res.errors || {};
        msg = errs.alasan || errs.nomor_resi || errs.kurir || errs.tanggal_pengiriman || errs.catatan || msg;
        if (errorBox) errorBox.textContent = msg; else A.toast("Gagal", msg, "error");
        return false;
    }

    // Kirim aksi sekali: tombol & modal terkunci selama request berjalan
    function run(button, modal, request, done) {
        if (button && button.disabled) return;
        A.busy(button, true);
        if (modal) modal.setAttribute("data-busy", "");
        request().then(function (res) {
            A.busy(button, false);
            if (modal) modal.removeAttribute("data-busy");
            if (done(res) && modal && !modal.hidden) A.closeModal(modal);
        });
    }

    /* ---------------- Pembayaran ---------------- */

    var verifyModal = $("verifyModal"), rejectModal = $("rejectModal"), proofModal = $("proofModal"),
        receiptRejectModal = $("receiptRejectModal"), shipModal = $("shipModal"), cancelModal = $("cancelModal");
    [verifyModal, rejectModal, proofModal, receiptRejectModal, shipModal, cancelModal].forEach(A.bindModal);

    var reviewing = null; // pembayaran / bukti yang sedang diputuskan

    function openVerify(p) {
        reviewing = p;
        $("verifyError").textContent = "";
        var tbody = $("verifyStockBody");
        A.loadingRow(tbody, 4);
        $("confirmVerifyBtn").disabled = true;
        A.openModal(verifyModal, $("confirmVerifyBtn"));

        var need = {};
        order.items.forEach(function (i) {
            var k = i.produk_id || ("x" + i.detail_id);
            if (!need[k]) need[k] = { id: i.produk_id, name: i.nama_produk, qty: 0 };
            need[k].qty += i.jumlah;
        });
        var rows = Object.keys(need).map(function (k) { return need[k]; });
        Promise.all(rows.map(function (r) {
            return r.id ? Api.get("/api/admin/produk/" + r.id) : Promise.resolve({ ok: false, status: 404 });
        })).then(function (results) {
            A.clear(tbody);
            rows.forEach(function (r, i) {
                var res = results[i];
                var stock = res.ok ? res.data.stok : null;
                var left = stock == null ? null : stock - r.qty;
                tbody.appendChild(el("tr", null, [
                    el("td", { text: r.name }),
                    el("td", { className: "is-num", text: r.qty }),
                    el("td", { className: "is-num", text: stock == null ? "-" : stock }),
                    el("td", { className: "is-num" + (left == null || left < 0 ? " ad-qty-out" : ""),
                               text: left == null ? "tidak ada" : left })
                ]));
            });
            $("confirmVerifyBtn").disabled = false;
        });
    }

    $("confirmVerifyBtn").addEventListener("click", function () {
        var p = reviewing;
        run(this, verifyModal, function () {
            return Api.post("/api/admin/pembayaran/" + p.pembayaran_id + "/verifikasi");
        }, function (res) {
            return afterAction(res, "Pembayaran terverifikasi", "Stok dikurangi dan pesanan diproses.", $("verifyError"));
        });
    });

    function openReject(p) {
        reviewing = p;
        $("rejectReason").value = "";
        $("rejectError").textContent = "";
        A.openModal(rejectModal, $("rejectReason"));
    }

    $("confirmRejectBtn").addEventListener("click", function () {
        var reason = $("rejectReason").value.trim();
        if (!reason) { $("rejectError").textContent = "Alasan penolakan wajib diisi."; $("rejectReason").focus(); return; }
        var p = reviewing;
        run(this, rejectModal, function () {
            return Api.post("/api/admin/pembayaran/" + p.pembayaran_id + "/tolak", { alasan: reason });
        }, function (res) {
            return afterAction(res, "Pembayaran ditolak", "Stok tidak berubah. Customer dapat mengunggah bukti baru.", $("rejectError"));
        });
    });

    function showProof(title, src, caption) {
        $("proofTitle").textContent = title;
        $("proofFull").alt = title;
        $("proofFull").src = src;
        $("proofCaption").textContent = caption;
        A.openModal(proofModal);
    }

    /* ---------------- Pengiriman ---------------- */

    var shipMode = "kirim";

    function openShip(mode) {
        shipMode = mode;
        var s = order.pengiriman;
        var kirim = mode === "kirim";
        $("shipTitle").textContent = kirim ? "Tandai Pesanan Dikirim" : "Perbarui Resi / Kurir";
        $("shipIntro").textContent = kirim
            ? "Status pesanan menjadi Dikirim. Customer dapat mengirim bukti penerimaan setelah barang sampai."
            : "Status tidak berubah. Perubahan tercatat di riwayat pesanan dan terlihat oleh Customer.";
        $("shipDateField").hidden = !kirim;
        $("shipSubmit").textContent = kirim ? "Tandai Dikirim" : "Simpan Perubahan";
        $("shipCourier").value = "";
        $("shipResi").value = kirim ? "" : (s.nomor_resi || "");
        $("shipDate").value = "";
        $("shipDate").max = A.dateKey(new Date()) + "T23:59";
        $("shipNote").value = "";
        $("shipError").textContent = "";
        A.openModal(shipModal, $("shipCourier"));
    }

    $("shipForm").addEventListener("submit", function (e) {
        e.preventDefault();
        var kirim = shipMode === "kirim";
        var resi = $("shipResi").value.trim();
        var kurir = $("shipCourier").value.trim();
        var catatan = $("shipNote").value.trim();
        $("shipError").textContent = "";
        if (resi && !/^[A-Za-z0-9](?:[A-Za-z0-9./-]{0,48}[A-Za-z0-9])?$/.test(resi)) {
            $("shipError").textContent = "Nomor resi hanya boleh berisi huruf, angka, '-', '/', atau '.', tanpa spasi.";
            $("shipResi").focus();
            return;
        }
        var body;
        if (kirim) {
            body = {};
            if (resi) body.nomor_resi = resi;
            if (kurir) body.kurir = kurir;
            if (catatan) body.catatan = catatan;
            if ($("shipDate").value) body.tanggal_pengiriman = $("shipDate").value;
        } else {
            if (!kurir && resi === (order.pengiriman.nomor_resi || "")) {
                $("shipError").textContent = "Isi kurir atau ubah nomor resi.";
                return;
            }
            body = { nomor_resi: resi || null };
            if (kurir) body.kurir = kurir;
            if (catatan) body.catatan = catatan;
        }
        var id = order.pengiriman.pengiriman_id;
        run($("shipSubmit"), shipModal, function () {
            return kirim ? Api.post("/api/admin/pengiriman/" + id + "/kirim", body)
                         : Api.patch("/api/admin/pengiriman/" + id, body);
        }, function (res) {
            return afterAction(res, kirim ? "Pesanan dikirim" : "Informasi pengiriman diperbarui",
                               kirim ? A.orderNo(order.pesanan_id) + " ditandai Dikirim." : res.message, $("shipError"));
        });
    });

    /* ---------------- Bukti penerimaan ---------------- */

    function approveReceipt(r, button) {
        if (!confirm("Setujui bukti penerimaan " + A.orderNo(order.pesanan_id) +
                     "? Pengiriman menjadi Diterima dan pesanan Selesai. Keputusan tidak dapat dibatalkan.")) return;
        run(button, null, function () {
            return Api.post("/api/admin/bukti-penerimaan/" + r.bukti_penerimaan_id + "/setujui");
        }, function (res) {
            return afterAction(res, "Bukti disetujui", "Pesanan " + A.orderNo(order.pesanan_id) + " selesai.");
        });
    }

    function openReceiptReject(r) {
        reviewing = r;
        $("receiptRejectReason").value = "";
        $("receiptRejectError").textContent = "";
        A.openModal(receiptRejectModal, $("receiptRejectReason"));
    }

    $("confirmReceiptRejectBtn").addEventListener("click", function () {
        var reason = $("receiptRejectReason").value.trim();
        if (!reason) { $("receiptRejectError").textContent = "Alasan penolakan wajib diisi."; $("receiptRejectReason").focus(); return; }
        var r = reviewing;
        run(this, receiptRejectModal, function () {
            return Api.post("/api/admin/bukti-penerimaan/" + r.bukti_penerimaan_id + "/tolak", { alasan: reason });
        }, function (res) {
            return afterAction(res, "Bukti ditolak", "Customer dapat mengirim foto baru.", $("receiptRejectError"));
        });
    });

    /* ---------------- Pembatalan ---------------- */

    function openCancel() {
        $("cancelReason").value = "";
        $("cancelError").textContent = "";
        $("cancelHelp").textContent = order.status_pesanan === "Processing"
            ? "Stok yang sudah dikurangi untuk pesanan ini dikembalikan. Pembatalan tidak dapat diubah kembali."
            : "Pembatalan tidak dapat diubah kembali.";
        A.openModal(cancelModal, $("cancelReason"));
    }

    $("confirmCancelBtn").addEventListener("click", function () {
        var reason = $("cancelReason").value.trim();
        if (!reason) { $("cancelError").textContent = "Alasan pembatalan wajib diisi."; $("cancelReason").focus(); return; }
        run(this, cancelModal, function () {
            return Api.post("/api/admin/pesanan/" + order.pesanan_id + "/batal", { alasan: reason });
        }, function (res) {
            return afterAction(res, "Pesanan dibatalkan", res.message, $("cancelError"));
        });
    });

    if (window.SweetiisAdminAuth) {
        window.SweetiisAdminAuth.ready().then(function (s) {
            me = s && s.admin ? s.admin : null;
            if (order && me) render(); // nama Admin di riwayat
        });
    }
    load();
})();
