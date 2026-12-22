/* =========================================================
   SWEETIIS - STATUS PESANAN & BUKTI PENERIMAAN (CUSTOMER, TAHAP 5)

   Satu script untuk tiga halaman (lihat data-orders-page):
     order-status.html          daftar pesanan Customer
     order-status.html?id=...   satu pesanan: ringkasan, pembayaran,
                                bukti penerimaan, riwayat status
     confirm-receipt.html?id=   kirim foto bukti penerimaan
     receipt-sent.html?id=      hasil pengiriman, mengikuti status bukti
   (payment-proof.html memakai payment-proof.js.)

   Semua data dari backend lewat api-client.js:
     GET  /api/pesanan                           daftar pesanan sendiri
     GET  /api/pesanan/<id>                      detail + riwayat + bukti
     POST /api/bukti-penerimaan/upload/<id>      FormData, Idempotency-Key
   Server yang memeriksa pemilik pesanan (404 untuk pesanan Customer lain),
   status pesanan, dan file. Tombol yang tampil mengikuti nilai dari server
   (dapat_unggah_pembayaran / dapat_unggah_bukti_penerimaan).
   Semua data dinamis dipasang lewat textContent (tanpa innerHTML).
========================================================= */

(function (global) {
    "use strict";

    var Api = global.SweetiisApi;
    var Customer = global.SweetiisCustomer;

    var page = document.body.getAttribute("data-orders-page");
    var main = document.getElementById("ordersMain");
    var orderId = (function () {
        var raw = new URLSearchParams(location.search).get("id") || "";
        if (/^\d+$/.test(raw)) return raw;
        var parsed = Api && Api.parseOrderNumber ? Api.parseOrderNumber(raw) : null;
        return parsed ? String(parsed) : (raw ? "invalid" : "");
    })();

    var ORDER_STATUS = { "Waiting Payment": "Menunggu Pembayaran", "Processing": "Diproses", "Shipped": "Dikirim",
                         "Completed": "Selesai", "Cancelled": "Dibatalkan" };
    var PAYMENT_STATUS = { "Pending": "Menunggu Verifikasi", "Verified": "Terverifikasi", "Rejected": "Ditolak" };
    var SHIPPING_STATUS = { "Preparing": "Disiapkan", "Shipped": "Dikirim", "Delivered": "Diterima" };
    var RECEIPT_STATUS = { "Pending": "Menunggu Verifikasi Admin", "Approved": "Disetujui", "Rejected": "Ditolak" };

    var ORDER_VARIANT = { "Waiting Payment": "warn", "Processing": "info", "Shipped": "maroon", "Completed": "ok", "Cancelled": "muted" };
    var RECEIPT_VARIANT = { "Pending": "warn", "Approved": "ok", "Rejected": "danger" };
    var PAYMENT_VARIANT = { "Pending": "warn", "Verified": "ok", "Rejected": "danger" };
    var SHIPPING_VARIANT = { "Preparing": "info", "Shipped": "maroon", "Delivered": "ok" };

    // Nama aktivitas riwayat_status_pesanan (jenis + status baru)
    var ACTIVITY = {
        "Pesanan|Waiting Payment": "Pesanan dibuat",
        "Pesanan|Processing": "Pesanan diproses",
        "Pesanan|Shipped": "Pesanan dikirim",
        "Pesanan|Completed": "Pesanan selesai",
        "Pesanan|Cancelled": "Pesanan dibatalkan",
        "Pembayaran|Pending": "Bukti pembayaran diunggah",
        "Pembayaran|Verified": "Pembayaran diverifikasi",
        "Pembayaran|Rejected": "Bukti pembayaran ditolak",
        "Pengiriman|Preparing": "Pesanan disiapkan",
        "Pengiriman|Shipped": "Pengiriman dimulai",
        "Pengiriman|Delivered": "Pesanan diterima Customer",
        "Bukti Penerimaan|Pending": "Bukti penerimaan diunggah",
        "Bukti Penerimaan|Approved": "Bukti penerimaan disetujui",
        "Bukti Penerimaan|Rejected": "Bukti penerimaan ditolak"
    };

    /* ---------------- Helper DOM (aman: hanya textContent) ---------------- */

    function byId(id) { return document.getElementById(id); }

    function el(tag, props, kids) {
        var node = document.createElement(tag);
        Object.keys(props || {}).forEach(function (key) {
            var value = props[key];
            if (value === undefined || value === null || value === false) return;
            if (key === "class") node.className = value;
            else if (key === "text") node.textContent = value;
            else node.setAttribute(key, value === true ? "" : value);
        });
        (kids || []).forEach(function (kid) {
            if (kid === null || kid === undefined || kid === false || kid === "") return;
            node.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
        });
        return node;
    }

    function svgIcon(path, className) {
        var ns = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        var p = document.createElementNS(ns, "path");
        p.setAttribute("d", path);
        svg.appendChild(p);
        return className ? el("div", { class: className }, [svg]) : svg;
    }

    function rupiah(value) {
        return "Rp" + Number(value || 0).toLocaleString("id-ID");
    }

    function dateTime(iso) {
        if (!iso) return "-";
        var d = new Date(iso);
        if (isNaN(d)) return "-";
        return d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) +
               ", " + d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    }

    function number(id) { return Api.orderNumber(id); }

    function url(file, id) { return file + "?id=" + encodeURIComponent(id); }

    function badge(label, variant) {
        return el("span", { class: "co-badge is-" + (variant || "muted"), text: label });
    }

    function orderBadge(order) {
        return badge(ORDER_STATUS[order.status_pesanan] || order.status_pesanan, ORDER_VARIANT[order.status_pesanan]);
    }

    function row(label, value, className) {
        return el("div", { class: className }, [el("dt", { text: label }), el("dd", {}, [value])]);
    }

    function button(href, label, extra) {
        return el("a", { class: "co-btn" + (extra || ""), href: href, text: label });
    }

    function allOrdersLink() {
        return el("a", { class: "co-back", href: "order-status.html" }, [svgIcon("M15 18l-6-6 6-6"), "Semua Pesanan"]);
    }

    function render(nodes) {
        main.replaceChildren.apply(main, nodes);
    }

    function message(title, text, extra) {
        return el("section", { class: "co-card co-message", role: "status" }, [el("h2", { text: title }), el("p", { text: text })].concat(extra || []));
    }

    function lastOf(list) { return list && list.length ? list[list.length - 1] : null; }

    /* ---------------- Login & error umum ---------------- */

    function goLogin(title, text) {
        if (global.SweetiisToast) global.SweetiisToast.queue(title, text, "error");
        location.replace(Customer.ORDERS_LOGIN_URL);
    }

    function requireLogin() {
        if (Customer.isLoggedIn()) return true;
        goLogin("Login diperlukan", "Silakan login sebagai Customer untuk melihat pesanan Anda.");
        return false;
    }

    // Hasil API gagal: 401 = sesi berakhir -> login; lainnya pesan jelas
    function apiFailed(res, before) {
        if (res.status === 401) {
            goLogin("Sesi login berakhir", "Silakan login kembali untuk melihat pesanan Anda.");
            return;
        }
        var text = res.status === 0
            ? "Tidak dapat terhubung ke server. Periksa koneksi, lalu muat ulang halaman."
            : res.status === 429
                ? "Terlalu banyak permintaan. Coba lagi sebentar lagi."
                : (res.message || "Data pesanan gagal dimuat.");
        var retry = el("button", { type: "button", class: "co-btn", text: "Coba Lagi" });
        retry.addEventListener("click", function () { start(true); });
        render((before || []).concat([message("Pesanan gagal dimuat", text, [retry])]));
    }

    function notFound(before) {
        render((before || []).concat([message("Pesanan tidak ditemukan", "Pesanan ini tidak ada di akun Anda.")]));
    }

    function loading(before) {
        render((before || []).concat([el("p", { class: "co-hint", role: "status", text: "Memuat pesanan..." })]));
    }

    function loadOrder() {
        return Api.get("/api/pesanan/" + encodeURIComponent(orderId));
    }

    /* ---------------- Daftar pesanan ---------------- */

    var listState = { page: 0, totalPages: 0, items: [] };

    function productsText(order) {
        return (order.rincian_produk || []).map(function (p) { return p.nama_produk + " × " + p.jumlah; }).join(", ");
    }

    function orderCard(o) {
        var badges = [orderBadge(o)];
        if (o.status_pembayaran) badges.push(" ", badge("Pembayaran: " + (PAYMENT_STATUS[o.status_pembayaran] || o.status_pembayaran), PAYMENT_VARIANT[o.status_pembayaran]));
        if (o.status_pengiriman && o.status_pesanan !== "Waiting Payment" && o.status_pesanan !== "Cancelled") {
            badges.push(" ", badge("Pengiriman: " + (SHIPPING_STATUS[o.status_pengiriman] || o.status_pengiriman), SHIPPING_VARIANT[o.status_pengiriman]));
        }
        if (o.status_bukti_penerimaan && o.status_pesanan === "Shipped") {
            badges.push(" ", badge("Bukti: " + (RECEIPT_STATUS[o.status_bukti_penerimaan] || o.status_bukti_penerimaan), RECEIPT_VARIANT[o.status_bukti_penerimaan]));
        }

        var shipping = [];
        if (o.nama_wilayah) shipping.push("Wilayah " + o.nama_wilayah);
        if (o.tanggal_pengiriman) shipping.push("dikirim " + dateTime(o.tanggal_pengiriman));
        if (o.nomor_resi) shipping.push("resi " + o.nomor_resi);

        var actions = [];
        if (o.dapat_unggah_pembayaran) actions.push(button(url("payment-proof.html", o.pesanan_id), "Kirim Bukti Pembayaran", " is-fit"));
        if (o.dapat_unggah_bukti_penerimaan) actions.push(button(url("confirm-receipt.html", o.pesanan_id), "Konfirmasi Pesanan Tiba", " is-fit"));
        actions.push(button(url("order-status.html", o.pesanan_id), "Lihat Pesanan", " is-outline is-fit"));

        return el("li", { class: "co-card co-order", "data-order-id": String(o.pesanan_id) }, [
            el("div", {}, [
                el("h2", { text: number(o.pesanan_id) }),
                el("p", { text: dateTime(o.tanggal_pesanan) + " · " + o.jumlah_item + " item · " + rupiah(o.total_harga) }),
                el("p", { class: "co-products", text: productsText(o) }),
                shipping.length ? el("p", { class: "co-shipping", text: shipping.join(" · ") }) : null,
                el("div", { class: "co-badges" }, badges)
            ]),
            el("div", { class: "co-actions" }, actions)
        ]);
    }

    function renderList() {
        var head = el("header", { class: "co-head is-center" }, [el("h1", { text: "Status Pesanan" })]);
        if (!listState.items.length) {
            render([head, message("Belum ada pesanan", "Pesanan yang Anda buat dengan akun ini akan tampil di sini.",
                                  [button("products.html", "Lihat Produk")])]);
            return;
        }
        var nodes = [head, el("ul", { class: "co-list" }, listState.items.map(orderCard))];
        if (listState.page < listState.totalPages) {
            var more = el("button", { type: "button", class: "co-btn is-outline is-fit co-more", text: "Muat Pesanan Lainnya" });
            more.addEventListener("click", function () {
                more.disabled = true;
                more.textContent = "Memuat...";
                loadListPage(listState.page + 1);
            });
            nodes.push(el("div", { class: "co-actions is-center" }, [more]));
        }
        render(nodes);
    }

    function loadListPage(n) {
        return Api.get("/api/pesanan?per_page=10&page=" + n).then(function (res) {
            if (!res.ok) { apiFailed(res); return; }
            listState.page = res.data.pagination.page;
            listState.totalPages = res.data.pagination.total_pages;
            listState.items = (n === 1 ? [] : listState.items).concat(res.data.items);
            renderList();
        });
    }

    /* ---------------- Detail pesanan ---------------- */

    function stepTime(order, status) {
        var found = (order.riwayat || []).filter(function (r) {
            return r.jenis_aktivitas === "Pesanan" && r.status_baru === status;
        });
        return found.length ? found[found.length - 1].waktu_perubahan : null;
    }

    function stepsNode(order) {
        if (order.status_pesanan === "Cancelled") {
            return el("p", { class: "co-note", text: "Pesanan ini dibatalkan" +
                (stepTime(order, "Cancelled") ? " pada " + dateTime(stepTime(order, "Cancelled")) : "") + "." });
        }
        var flow = ["Waiting Payment", "Processing", "Shipped", "Completed"];
        var reached = flow.indexOf(order.status_pesanan);
        var labels = ["Pesanan Dibuat", "Diproses", "Dikirim", "Selesai"];
        return el("ol", { class: "co-steps" }, flow.map(function (status, i) {
            var done = i <= reached;
            var time = i === 0 ? order.tanggal_pesanan : stepTime(order, status);
            return el("li", { class: done ? "is-done" : null, "aria-current": i === reached ? "step" : null }, [
                el("span", { text: done ? "✓" : String(i + 1) }),
                labels[i],
                done && time ? el("small", { text: dateTime(time) }) : null
            ]);
        }));
    }

    function itemsNode(order) {
        return el("ul", { class: "co-items" }, (order.items || []).map(function (i) {
            return el("li", {}, [
                el("span", {}, [el("strong", { text: i.nama_produk }), el("small", { text: i.jumlah + " × " + rupiah(i.harga_satuan) })]),
                el("span", { text: rupiah(i.subtotal) })
            ]);
        }));
    }

    function paymentSection(order) {
        var payments = (order.pembayaran || []).slice().reverse();
        var last = lastOf(order.pembayaran);
        var note = "";
        if (order.dapat_unggah_pembayaran) {
            note = last && last.status_pembayaran === "Rejected"
                ? "Bukti pembayaran terakhir ditolak. Silakan kirim bukti pembayaran yang baru."
                : "Pesanan menunggu pembayaran. Kirim bukti pembayaran setelah membayar.";
        } else if (order.status_pesanan === "Waiting Payment" && last && last.status_pembayaran === "Pending") {
            note = "Bukti pembayaran sedang menunggu verifikasi Admin. Pesanan diproses setelah pembayaran terverifikasi.";
        } else if (order.status_pesanan === "Waiting Payment" && order.kedaluwarsa) {
            note = "Batas waktu pembayaran pesanan ini sudah lewat.";
        }
        if (!payments.length && !note) return null;
        return el("section", { class: "co-card", id: "pembayaran" }, [
            el("h2", { text: "Bukti Pembayaran" }),
            payments.length ? el("ul", { class: "co-receipts" }, payments.map(function (p) {
                return el("li", {}, [
                    badge(PAYMENT_STATUS[p.status_pembayaran] || p.status_pembayaran, PAYMENT_VARIANT[p.status_pembayaran]),
                    el("p", { text: p.metode_pembayaran + " · dikirim " + dateTime(p.tanggal_pembayaran) }),
                    p.status_pembayaran === "Rejected" && p.alasan_penolakan ? el("p", { text: "Alasan: " + p.alasan_penolakan }) : null
                ]);
            })) : null,
            order.batas_pembayaran && order.dapat_unggah_pembayaran
                ? el("p", { class: "co-hint", text: "Batas pembayaran: " + dateTime(order.batas_pembayaran) + "." }) : null,
            note ? el("p", { class: "co-hint", text: note }) : null,
            order.dapat_unggah_pembayaran
                ? button(url("payment-proof.html", order.pesanan_id), payments.length ? "Kirim Ulang Bukti Pembayaran" : "Kirim Bukti Pembayaran", " is-block")
                : null
        ]);
    }

    function confirmNote(order, last) {
        if (order.status_pesanan === "Waiting Payment" || order.status_pesanan === "Processing") {
            return "Konfirmasi pesanan tersedia setelah pesanan dikirim.";
        }
        if (order.status_pesanan === "Completed") return "Pesanan ini sudah selesai.";
        if (order.status_pesanan === "Cancelled") return "Pesanan ini dibatalkan, sehingga tidak perlu dikonfirmasi.";
        if (last && last.status_bukti === "Pending") {
            return "Bukti penerimaan sedang menunggu pemeriksaan Admin. Pesanan dinyatakan selesai setelah bukti disetujui.";
        }
        return "";
    }

    function receiptSection(order) {
        var receipts = (order.bukti_penerimaan || []).slice().reverse();
        var last = lastOf(order.bukti_penerimaan);
        var action;
        if (order.dapat_unggah_bukti_penerimaan) {
            action = [button(url("confirm-receipt.html", order.pesanan_id), "Konfirmasi Pesanan Tiba", " is-block")];
        } else {
            var waiting = order.status_pesanan === "Waiting Payment" || order.status_pesanan === "Processing";
            action = [
                waiting ? el("button", { type: "button", class: "co-btn is-block", id: "confirmArrivalBtn", disabled: true,
                                         "aria-describedby": "confirmNote", text: "Konfirmasi Pesanan Tiba" }) : null,
                el("p", { class: "co-hint", id: "confirmNote", text: confirmNote(order, last) })
            ];
        }
        return el("section", { class: "co-card", id: "bukti" }, [
            el("h2", { text: "Bukti Penerimaan" }),
            receipts.length ? el("ul", { class: "co-receipts" }, receipts.map(function (r) {
                return el("li", {}, [
                    badge(RECEIPT_STATUS[r.status_bukti] || r.status_bukti, RECEIPT_VARIANT[r.status_bukti]),
                    el("p", { text: "Dikirim " + dateTime(r.tanggal_upload) }),
                    r.status_bukti === "Rejected" && r.alasan_penolakan ? el("p", { text: "Alasan: " + r.alasan_penolakan }) : null
                ]);
            })) : el("p", { text: "Setelah pesanan sampai, kirim foto barang yang Anda terima." })
        ].concat(action));
    }

    // Riwayat dari tabel riwayat_status_pesanan, urut waktu sebenarnya
    function historySection(order) {
        var list = (order.riwayat || []).slice().sort(function (a, b) {
            var ta = Date.parse(a.waktu_perubahan) || 0, tb = Date.parse(b.waktu_perubahan) || 0;
            return ta - tb || a.riwayat_id - b.riwayat_id;
        });
        return el("section", { class: "co-card", id: "riwayat" }, [
            el("h2", { text: "Riwayat Pesanan" }),
            list.length ? el("ol", { class: "co-receipts co-history" }, list.map(function (r) {
                var label = ACTIVITY[r.jenis_aktivitas + "|" + r.status_baru] || (r.jenis_aktivitas + ": " + r.status_baru);
                return el("li", { "data-riwayat-id": String(r.riwayat_id) }, [
                    el("strong", { text: label }),
                    el("p", { text: dateTime(r.waktu_perubahan) + (r.pelaku ? " · oleh " + r.pelaku : "") }),
                    r.keterangan ? el("p", { text: r.keterangan }) : null
                ]);
            })) : el("p", { text: "Belum ada riwayat yang tercatat." })
        ]);
    }

    function detailNodes(order) {
        var kirim = order.pengiriman || {};
        var lastPay = lastOf(order.pembayaran);
        var headBadges = [orderBadge(order)];
        if (lastPay && order.status_pesanan === "Waiting Payment") {
            headBadges.push(" ", badge("Pembayaran: " + (PAYMENT_STATUS[lastPay.status_pembayaran] || lastPay.status_pembayaran), PAYMENT_VARIANT[lastPay.status_pembayaran]));
        }
        var shippingRows = [
            row("Wilayah", kirim.nama_wilayah || "-"),
            row("Ongkos Kirim", rupiah(order.biaya_pengiriman)),
            row("Status", kirim.status_pengiriman ? (SHIPPING_STATUS[kirim.status_pengiriman] || kirim.status_pengiriman) : "-"),
            kirim.tanggal_pengiriman ? row("Tanggal Kirim", dateTime(kirim.tanggal_pengiriman)) : null,
            kirim.nomor_resi ? row("Nomor Resi", kirim.nomor_resi) : null,
            kirim.tanggal_diterima ? row("Tanggal Diterima", dateTime(kirim.tanggal_diterima)) : null
        ];
        return [
            allOrdersLink(),
            el("header", { class: "co-head is-center" }, [
                el("h1", { text: "Status Pesanan" }),
                el("p", { class: "co-order-id" }, [el("span", { id: "detailOrderId", text: number(order.pesanan_id) }), " "].concat(headBadges))
            ]),
            el("section", { class: "co-card co-progress", "aria-label": "Perkembangan pesanan" }, [stepsNode(order)]),
            el("section", { class: "co-card", id: "ringkasan" }, [
                el("h2", { text: "Ringkasan Pesanan" }),
                el("p", { class: "co-hint", text: "Dipesan " + dateTime(order.tanggal_pesanan) }),
                itemsNode(order),
                el("div", { class: "co-info-grid" }, [
                    el("div", { class: "co-info" }, [el("h3", { text: "Informasi Pembayaran" }), el("dl", { class: "co-rows" }, [
                        row("Metode", lastPay ? lastPay.metode_pembayaran : "-"),
                        row("Status", lastPay ? (PAYMENT_STATUS[lastPay.status_pembayaran] || lastPay.status_pembayaran) : "Belum ada bukti")
                    ])]),
                    el("div", { class: "co-info" }, [el("h3", { text: "Informasi Penerima" }), el("dl", { class: "co-rows" }, [
                        row("Nama", kirim.nama_penerima || "-"),
                        row("No. HP", kirim.no_telepon_penerima || "-")
                    ])]),
                    el("div", { class: "co-info is-wide" }, [el("h3", { text: "Alamat Pengiriman" }), el("p", { text: kirim.alamat_pengiriman || "-" })]),
                    el("div", { class: "co-info is-wide" }, [el("h3", { text: "Informasi Pengiriman" }), el("dl", { class: "co-rows" }, shippingRows)])
                ]),
                el("dl", { class: "co-rows" }, [
                    row("Subtotal Produk", rupiah(order.subtotal_produk)),
                    row("Ongkos Kirim", rupiah(order.biaya_pengiriman)),
                    row("Total", rupiah(order.total_harga), "is-total")
                ])
            ]),
            paymentSection(order),
            receiptSection(order),
            historySection(order)
        ].filter(Boolean);
    }

    function renderStatus() {
        if (!orderId) {
            loading();
            return loadListPage(1);
        }
        loading([allOrdersLink()]);
        if (orderId === "invalid") { notFound([allOrdersLink()]); return Promise.resolve(); }
        return loadOrder().then(function (res) {
            if (res.ok) { render(detailNodes(res.data)); return; }
            if (res.status === 404) { notFound([allOrdersLink()]); return; }
            apiFailed(res, [allOrdersLink()]);
        });
    }

    /* ---------------- Hasil pengiriman bukti (receipt-sent.html) ---------------- */

    var CHECK_PATH = "M4 12.5l5 5L20 6.5";
    var CROSS_PATH = "M6 6l12 12M18 6L6 18";

    var SENT_VIEW = {
        "Pending": { icon: CHECK_PATH, title: "Bukti Berhasil Dikirim!",
                     text: "Terima kasih sudah mengonfirmasi pesanan Anda. Bukti penerimaan sedang menunggu verifikasi Admin; pesanan dinyatakan selesai setelah Admin menyetujui bukti ini." },
        "Approved": { icon: CHECK_PATH, title: "Bukti Penerimaan Disetujui",
                      text: "Admin sudah menyetujui bukti penerimaan Anda." },
        "Rejected": { icon: CROSS_PATH, title: "Bukti Penerimaan Ditolak",
                      text: "Admin menolak foto yang Anda kirim. Pesanan belum selesai; silakan kirim foto baru." }
    };

    function renderSent() {
        if (!orderId || orderId === "invalid") { location.replace("order-status.html"); return Promise.resolve(); }
        loading();
        return loadOrder().then(function (res) {
            if (!res.ok) {
                if (res.status === 404) { notFound([allOrdersLink()]); return; }
                apiFailed(res, [allOrdersLink()]);
                return;
            }
            var order = res.data;
            var receipt = lastOf(order.bukti_penerimaan);
            var view = receipt && SENT_VIEW[receipt.status_bukti];
            if (!view) {
                // Belum pernah ada bukti: jangan tampilkan "berhasil"
                location.replace(url("order-status.html", order.pesanan_id));
                return;
            }
            var completed = order.status_pesanan === "Completed";
            var text = view.text + (receipt.status_bukti === "Approved" && completed ? " Pesanan ini telah selesai. Terima kasih." : "");
            document.title = view.title.replace("!", "") + " - Sweetiis";
            var resend = order.dapat_unggah_bukti_penerimaan
                ? button(url("confirm-receipt.html", order.pesanan_id), "Kirim Foto Baru", " is-block") : null;
            render([el("section", { class: "co-card co-sent" }, [
                svgIcon(view.icon, "co-check" + (receipt.status_bukti === "Rejected" ? " is-rejected" : "")),
                el("h1", { text: view.title }),
                el("p", { text: text }),
                el("dl", { class: "co-rows" }, [
                    row("Nomor Pesanan", number(order.pesanan_id)),
                    row("Waktu Upload", dateTime(receipt.tanggal_upload)),
                    row("Status Bukti", badge(RECEIPT_STATUS[receipt.status_bukti] || receipt.status_bukti, RECEIPT_VARIANT[receipt.status_bukti])),
                    row("Status Pesanan", badge(ORDER_STATUS[order.status_pesanan] || order.status_pesanan, ORDER_VARIANT[order.status_pesanan])),
                    receipt.status_bukti === "Rejected" && receipt.alasan_penolakan ? row("Alasan", receipt.alasan_penolakan) : null
                ]),
                resend,
                button(url("order-status.html", order.pesanan_id), "Kembali ke Status Pesanan", " is-block" + (resend ? " is-outline" : "")),
                el("a", { class: "co-link", href: "order-status.html", text: "Lihat Semua Pesanan" })
            ])]);
        });
    }

    /* ---------------- Konfirmasi pesanan tiba (confirm-receipt.html) ---------------- */

    var picker = null;
    var sending = false;
    var current = null;

    function setSending(state) {
        sending = state;
        picker.setBusy(state);
        byId("sendButton").disabled = state || !picker.photo();
        byId("sendButton").textContent = state ? "Mengirim..." : "Kirim Bukti";
    }

    function blockConfirm(title, text) {
        byId("confirmForm").hidden = true;
        byId("confirmBlocked").hidden = false;
        byId("confirmBlockedTitle").textContent = title;
        byId("confirmBlockedText").textContent = text;
    }

    function renderConfirmOrder(order) {
        current = order;
        var last = lastOf(order.bukti_penerimaan);
        byId("confirmOrderId").textContent = number(order.pesanan_id);
        byId("backLink").href = url("order-status.html", order.pesanan_id);

        if (!order.dapat_unggah_bukti_penerimaan) {
            if (last && last.status_bukti === "Pending") {
                blockConfirm("Bukti penerimaan sudah dikirim", "Bukti penerimaan pesanan ini sedang menunggu pemeriksaan Admin.");
            } else if (order.status_pesanan === "Completed") {
                blockConfirm("Pesanan sudah selesai", "Bukti penerimaan pesanan ini sudah disetujui Admin.");
            } else if (order.status_pesanan === "Cancelled") {
                blockConfirm("Bukti penerimaan tidak dapat dikirim", "Pesanan ini dibatalkan.");
            } else {
                blockConfirm("Bukti penerimaan tidak dapat dikirim",
                             "Konfirmasi pesanan tersedia setelah pesanan dikirim. Status saat ini: " +
                             (ORDER_STATUS[order.status_pesanan] || order.status_pesanan) + ".");
            }
            return;
        }
        byId("confirmBlocked").hidden = true;
        byId("confirmForm").hidden = false;
        var rejected = last && last.status_bukti === "Rejected";
        byId("confirmRejected").hidden = !rejected;
        byId("confirmRejected").textContent = rejected
            ? "Bukti sebelumnya ditolak Admin." + (last.alasan_penolakan ? " Alasan: " + last.alasan_penolakan : "")
            : "";
        setSending(false);
    }

    function renderConfirm() {
        if (sending) return Promise.resolve();
        if (!orderId || orderId === "invalid") {
            blockConfirm("Pesanan tidak ditemukan", "Nomor pesanan tidak ada pada alamat halaman ini.");
            return Promise.resolve();
        }
        byId("confirmOrderId").textContent = "Memuat pesanan...";
        return loadOrder().then(function (res) {
            if (res.ok) { renderConfirmOrder(res.data); return; }
            byId("confirmOrderId").textContent = "";
            if (res.status === 401) { goLogin("Sesi login berakhir", "Silakan login kembali untuk mengonfirmasi pesanan."); return; }
            if (res.status === 404) { blockConfirm("Pesanan tidak ditemukan", "Pesanan ini tidak ada di akun Anda."); return; }
            blockConfirm("Pesanan gagal dimuat", (res.status === 0 ? "Tidak dapat terhubung ke server." : (res.message || "Terjadi kesalahan.")) +
                         " Muat ulang halaman untuk mencoba lagi.");
        });
    }

    // Respons upload tidak diterima / 409: periksa server sebelum menganggap gagal
    function receiptOnServer() {
        return loadOrder().then(function (res) {
            if (!res.ok) return null;
            var last = lastOf(res.data.bukti_penerimaan);
            return last && (last.status_bukti === "Pending" || last.status_bukti === "Approved") ? last : false;
        });
    }

    function sendReceipt() {
        if (sending || !current) return;
        var photo = picker.photo();
        if (!photo) {
            picker.showError("Pilih foto bukti penerimaan terlebih dahulu.");
            byId("photoButton").focus();
            return;
        }
        setSending(true);
        picker.showError("");

        var scope = "terima-" + current.pesanan_id;
        var key = Api.idempotency.key(scope, { pesanan: current.pesanan_id, name: photo.name, size: photo.size, type: photo.type });
        var form = new FormData(); // Content-Type + boundary diatur browser
        form.append("bukti", photo.blob, photo.name);
        var done = function () {
            Api.idempotency.clear(scope);
            location.replace(url("receipt-sent.html", current.pesanan_id));
        };

        Api.upload("/api/bukti-penerimaan/upload/" + encodeURIComponent(current.pesanan_id), form, { idempotencyKey: key })
            .then(function (res) {
                if (res.ok) { done(); return; }
                if (res.status === 401) {
                    setSending(false);
                    goLogin("Sesi login berakhir", "Silakan login kembali, lalu kirim ulang bukti penerimaan.");
                    return;
                }
                if (res.status === 409 && res.errors && res.errors["Idempotency-Key"]) {
                    Api.idempotency.clear(scope);
                    setSending(false);
                    picker.showError("Upload sebelumnya memakai data berbeda. Silakan kirim ulang.");
                    return;
                }
                if (res.status === 0 || res.status === 409 || res.status >= 500) {
                    return receiptOnServer().then(function (found) {
                        if (found) { done(); return; }
                        setSending(false);
                        if (found === null) {
                            picker.showError("Status upload belum dapat dipastikan karena koneksi terputus. " +
                                             "Coba kirim lagi; bukti tidak akan tercatat dua kali.");
                            return;
                        }
                        picker.showError(res.message || "Bukti penerimaan gagal dikirim.");
                        if (res.status === 409) renderConfirm();
                    });
                }
                setSending(false);
                var detail = res.errors && res.errors.bukti;
                picker.showError(typeof detail === "string" ? detail
                    : res.status === 429 ? "Terlalu banyak percobaan. Coba lagi sebentar lagi."
                    : (res.message || "Bukti penerimaan gagal dikirim."));
            });
    }

    function bindConfirm() {
        picker = global.SweetiisPhotoPicker.create(global.SweetiisReceipts, function () { if (!sending) setSending(false); });
        byId("confirmForm").addEventListener("submit", function (e) {
            e.preventDefault();
            sendReceipt();
        });
    }

    /* ---------------- Mulai ---------------- */

    var renderPage = { status: renderStatus, confirm: renderConfirm, sent: renderSent }[page];

    // Status login selalu dari server (customer-session.js)
    function start(fresh) {
        return Customer.ready(fresh === true).then(function (state) {
            if (!state.known) {
                if (page !== "confirm") apiFailed({ status: 0 });
                return;
            }
            if (requireLogin()) return renderPage();
        });
    }

    if (page === "confirm") bindConfirm();
    start().then(function () {
        // Tautan #ringkasan / #riwayat: isinya baru ada setelah dirender
        var target = location.hash && byId(location.hash.slice(1));
        if (target) target.scrollIntoView();
    });

    // Login/logout/session berakhir (juga di tab lain)
    global.addEventListener(Customer.EVENT, function () { if (!sending) start(); });

    // Dibuka lagi lewat tombol Back: baca ulang status dari server
    global.addEventListener("pageshow", function (event) {
        if (event.persisted) start(true);
    });
})(window);
