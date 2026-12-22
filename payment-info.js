/* =========================================================
   SWEETIIS - INFO PEMBAYARAN (QRIS & Mandiri Virtual Account)
   Dipakai cart.html (checkout) dan payment-proof.html (unggah ulang
   bukti), supaya data pembayaran hanya ditulis di SATU tempat.

   Pemakaian di HTML:
     <div data-pay-qris></div>     panel QRIS
     <div data-pay-va></div>       panel Bank Mandiri - Virtual Account
   lalu:
     SweetiisPaymentInfo.mount();          (sekali, setelah DOM siap)
     SweetiisPaymentInfo.setTotal(angka);  (total pesanan dari server)

   Nominal SELALU dari total pesanan yang dihitung server (cart.html:
   pratinjau checkout; payment-proof.html: data pesanan). File ini tidak
   menghitung harga/ongkir dan tidak mengirim apa pun ke server.
   Data BNI belum tersedia, jadi tidak ditampilkan.

   STATUS KEAKTIFAN: QRIS dan Virtual Account di bawah BELUM dikonfirmasi
   aktif. Selama CONFIG.aktif = false, setiap panel menampilkan peringatan
   "menunggu konfirmasi keaktifan" dan <div data-pay-notice></div> diisi
   pemberitahuan umum. Ubah ke true HANYA setelah pemilik usaha memastikan
   QRIS dan VA benar-benar aktif dan dana masuk ke rekening Sweetiis.
========================================================= */

(function (global) {
    "use strict";

    var CONFIG = {
        qrisImage: "images/qris-payment.png",
        bankName: "Bank Mandiri",
        bankType: "Virtual Account",
        bankLogo: "images/bank.png",
        vaNumber: "8801081234567890",
        // false = QRIS & VA menunggu konfirmasi keaktifan (jangan dipakai bayar)
        aktif: false,
        whatsapp: "https://wa.me/6282325337253",
        whatsappLabel: "+62 823-2533-7253"
    };

    var currentTotal = null;

    function digitsOnly(value) {
        return String(value == null ? "" : value).replace(/\D/g, "");
    }

    // 8801081234567890 -> "8801 0812 3456 7890" (hanya tampilan)
    function groupDigits(value) {
        return digitsOnly(value).replace(/(\d{4})(?=\d)/g, "$1 ");
    }

    // Format sama dengan ringkasan checkout (SweetiisCheckout.rupiah)
    function rupiah(value) {
        if (global.SweetiisCheckout && typeof global.SweetiisCheckout.rupiah === "function") {
            return global.SweetiisCheckout.rupiah(value);
        }
        var n = Math.round(Number(value) || 0);
        return "Rp " + n.toLocaleString("id-ID");
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function copyIcon() {
        var ns = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        var back = document.createElementNS(ns, "rect");
        back.setAttribute("x", "8"); back.setAttribute("y", "8");
        back.setAttribute("width", "12"); back.setAttribute("height", "12"); back.setAttribute("rx", "2");
        var front = document.createElementNS(ns, "path");
        front.setAttribute("d", "M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3");
        svg.appendChild(back);
        svg.appendChild(front);
        return svg;
    }

    function notify(title, message, type) {
        if (global.SweetiisToast && typeof global.SweetiisToast.show === "function") {
            global.SweetiisToast.show(title, message || "", type || "success");
            return;
        }
        global.alert(message ? title + "\n" + message : title);
    }

    // Clipboard API (HTTPS/localhost); cadangan execCommand untuk browser lama
    function writeClipboard(value) {
        if (global.navigator && navigator.clipboard && global.isSecureContext) {
            return navigator.clipboard.writeText(value).then(function () { return true; }, function () {
                return legacyCopy(value);
            });
        }
        return Promise.resolve(legacyCopy(value));
    }

    function legacyCopy(value) {
        var area = document.createElement("textarea");
        area.value = value;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.top = "-1000px";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        var ok = false;
        try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
        document.body.removeChild(area);
        return ok;
    }

    function copyButton(label, getValue, successTitle) {
        var button = el("button", "pay-copy");
        button.type = "button";
        button.appendChild(document.createTextNode("Salin"));
        button.appendChild(copyIcon());
        button.setAttribute("aria-label", label);
        button.addEventListener("click", function () {
            var value = getValue();
            if (!value) {
                notify("Belum dapat disalin", "Total pembayaran belum tersedia.", "error");
                return;
            }
            writeClipboard(value).then(function (ok) {
                if (ok) {
                    button.classList.add("is-copied");
                    global.setTimeout(function () { button.classList.remove("is-copied"); }, 1500);
                    notify(successTitle, value, "success");
                } else {
                    notify("Gagal menyalin", "Salin manual: " + value, "error");
                }
            });
        });
        return button;
    }

    function steps(items) {
        var list = el("ol", "pay-steps");
        if (!CONFIG.aktif) {
            var wrap = el("div", "pay-steps-wrap");
            wrap.appendChild(el("p", "pay-steps-note",
                "Langkah berikut baru berlaku setelah metode ini dikonfirmasi aktif:"));
            wrap.appendChild(list);
            fill(list, items);
            return wrap;
        }
        fill(list, items);
        return list;
    }

    function fill(list, items) {
        items.forEach(function (item) {
            var li = el("li");
            if (typeof item === "string") {
                li.textContent = item;
            } else {
                item.forEach(function (part) { li.appendChild(part); });
            }
            list.appendChild(li);
        });
    }

    function amountText() {
        var strong = el("strong", "pay-amount-text", currentTotal === null ? "-" : rupiah(currentTotal));
        strong.setAttribute("data-pay-amount", "");
        return strong;
    }

    function whatsappLink() {
        var wa = el("a", "pay-pending-link", CONFIG.whatsappLabel);
        wa.href = CONFIG.whatsapp;
        wa.target = "_blank";
        wa.rel = "noopener";
        return wa;
    }

    // Peringatan "belum aktif" per panel; tidak dirender bila CONFIG.aktif = true
    function pendingNotice(methodName, target) {
        var box = el("div", "pay-pending");
        box.setAttribute("role", "note");
        box.appendChild(el("strong", "pay-pending-title",
            methodName + " menunggu konfirmasi keaktifan"));
        var text = el("p", "pay-pending-text");
        text.appendChild(document.createTextNode(
            "Tampilan ini bukan bukti bahwa " + methodName + " sudah aktif. " +
            "Jangan melakukan pembayaran sungguhan ke " + target +
            " ini sampai Sweetiis mengonfirmasi bahwa metode ini sudah aktif. " +
            "Untuk informasi pembayaran, hubungi Admin melalui WhatsApp "));
        text.appendChild(whatsappLink());
        text.appendChild(document.createTextNode("."));
        box.appendChild(text);
        return box;
    }

    // Pemberitahuan umum di dekat pilihan metode pembayaran
    function renderNotice(root) {
        root.textContent = "";
        if (CONFIG.aktif) { root.hidden = true; return; }
        root.hidden = false;
        var box = el("div", "pay-pending pay-pending-general");
        box.setAttribute("role", "note");
        box.appendChild(el("strong", "pay-pending-title",
            "Pembayaran QRIS dan Virtual Account belum aktif"));
        var text = el("p", "pay-pending-text");
        text.appendChild(document.createTextNode(
            "Kedua metode masih menunggu konfirmasi keaktifan dan belum boleh dipakai " +
            "untuk pembayaran sungguhan. Jangan mengirim uang ke QRIS atau nomor Virtual Account " +
            "yang tampil di halaman ini. Hubungi Admin melalui WhatsApp "));
        text.appendChild(whatsappLink());
        text.appendChild(document.createTextNode(" sebelum melakukan pembayaran."));
        box.appendChild(text);
        root.appendChild(box);
    }

    function renderQris(root) {
        root.textContent = "";
        root.classList.add("pay-panel", "pay-qris");

        root.appendChild(el("h4", "pay-panel-title", "Bayar dengan QRIS"));
        if (!CONFIG.aktif) root.appendChild(pendingNotice("QRIS", "kode QRIS"));

        var figure = el("figure", "pay-qris-figure");
        var img = el("img", "pay-qris-img");
        img.src = CONFIG.qrisImage;
        img.alt = CONFIG.aktif ? "Kode QRIS Sweetiis untuk pembayaran"
            : "Kode QRIS Sweetiis (menunggu konfirmasi keaktifan, jangan dipakai membayar)";
        img.width = 230;
        img.height = 288;
        img.decoding = "async";
        figure.appendChild(img);
        if (!CONFIG.aktif) {
            figure.appendChild(el("figcaption", "pay-pending-badge",
                "Belum aktif \u2013 jangan dipindai untuk membayar"));
        }

        var open = el("a", "pay-qris-open", "Buka gambar QRIS ukuran penuh");
        open.href = CONFIG.qrisImage;
        open.target = "_blank";
        open.rel = "noopener";
        figure.appendChild(open);
        root.appendChild(figure);

        root.appendChild(steps([
            "Buka aplikasi m-banking atau dompet digital yang mendukung QRIS.",
            "Pindai kode QRIS di atas. Di ponsel, Anda dapat menyimpan gambar QRIS lalu memilihnya dari galeri.",
            [document.createTextNode("Masukkan nominal tepat sebesar "), amountText(),
                document.createTextNode(" (Total Pembayaran), lalu selesaikan pembayaran.")],
            "Simpan foto atau screenshot bukti pembayaran, lalu unggah pada form di bawah."
        ]));
    }

    function renderVa(root) {
        root.textContent = "";
        root.classList.add("pay-panel", "pay-va");

        if (!CONFIG.aktif) root.appendChild(pendingNotice("Virtual Account", "nomor Virtual Account"));

        var card = el("div", "bank-card pay-va-card");

        var header = el("div", "bank-header");
        var logo = el("img", "pay-va-logo");
        logo.src = CONFIG.bankLogo;
        logo.alt = "Logo Bank Mandiri";
        header.appendChild(logo);
        var titles = el("div");
        titles.appendChild(el("h4", null, CONFIG.bankName + " \u2013 " + CONFIG.bankType));
        titles.appendChild(el("p", null, CONFIG.aktif ? "Transfer ke nomor Virtual Account berikut"
            : "Belum aktif \u2013 jangan transfer ke nomor ini"));
        header.appendChild(titles);
        card.appendChild(header);

        var vaSection = el("div", "va-section");
        vaSection.appendChild(el("span", "pay-field-label", "Nomor Virtual Account"));
        var vaBox = el("div", "copy-box");
        var vaValue = el("span", "pay-va-number", groupDigits(CONFIG.vaNumber));
        vaValue.setAttribute("data-pay-va-number", "");
        vaBox.appendChild(vaValue);
        vaBox.appendChild(copyButton("Salin nomor Virtual Account", function () {
            return digitsOnly(CONFIG.vaNumber);
        }, "Nomor Virtual Account berhasil disalin"));
        vaSection.appendChild(vaBox);
        card.appendChild(vaSection);

        var totalSection = el("div", "va-section");
        totalSection.appendChild(el("span", "pay-field-label", "Total Pembayaran"));
        var totalBox = el("div", "copy-box");
        var totalValue = el("span", "pay-va-total payment-total", currentTotal === null ? "-" : rupiah(currentTotal));
        totalValue.setAttribute("data-pay-amount", "");
        totalBox.appendChild(totalValue);
        totalBox.appendChild(copyButton("Salin nominal pembayaran", function () {
            return currentTotal === null ? "" : String(Math.round(currentTotal));
        }, "Nominal pembayaran berhasil disalin"));
        totalSection.appendChild(totalBox);
        card.appendChild(totalSection);

        root.appendChild(card);

        root.appendChild(steps([
            "Buka m-banking, internet banking, atau ATM, lalu pilih pembayaran/transfer ke Virtual Account Mandiri.",
            "Masukkan nomor Virtual Account di atas (tombol Salin menyalin nomor tanpa spasi).",
            [document.createTextNode("Pastikan nominal sama dengan Total Pembayaran: "), amountText(),
                document.createTextNode(".")],
            "Simpan foto atau screenshot bukti transfer, lalu unggah pada form di bawah."
        ]));
    }

    function mount(scope) {
        var base = scope || document;
        Array.prototype.forEach.call(base.querySelectorAll("[data-pay-notice]"), renderNotice);
        Array.prototype.forEach.call(base.querySelectorAll("[data-pay-qris]"), renderQris);
        Array.prototype.forEach.call(base.querySelectorAll("[data-pay-va]"), renderVa);
    }

    // Total pesanan dari server; null = belum diketahui
    function setTotal(total) {
        var n = Number(total);
        currentTotal = total === null || total === undefined || !isFinite(n) ? null : n;
        Array.prototype.forEach.call(document.querySelectorAll("[data-pay-amount]"), function (node) {
            node.textContent = currentTotal === null ? "-" : rupiah(currentTotal);
        });
    }

    global.SweetiisPaymentInfo = {
        mount: mount,
        setTotal: setTotal,
        vaNumber: function () { return digitsOnly(CONFIG.vaNumber); },
        aktif: function () { return CONFIG.aktif === true; }
    };

    // Panel dipasang otomatis setelah DOM siap
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function () { mount(); });
    } else {
        mount();
    }
})(window);
