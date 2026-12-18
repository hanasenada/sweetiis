/* =========================================================
   SWEETIIS - SIMPAN PESANAN SAAT CHECKOUT (cart.html)

   Alur pembayaran TIDAK berubah. Saat Customer menekan
   "Saya Sudah Bayar", completePayment() di cart.html memanggil
   SweetiisCheckout.saveOrder() untuk menyimpan pesanan ke
   localStorage "sweetiisOrders" (lihat sweetiis-store.js),
   lalu proses berjalan seperti biasa ke success.html.

   Bukti pembayaran bersifat opsional: gambar diperkecil
   otomatis agar muat di penyimpanan browser.

   Wajib dimuat SETELAH products-data.js dan sweetiis-store.js.
========================================================= */

(function (global) {
    "use strict";

    var MAX_SIZE = 1000;      // sisi terpanjang gambar bukti (px)
    var QUALITY = 0.72;       // kualitas JPEG
    var proof = null;         // data URL bukti pembayaran
    var proofName = "";

    function value(id) {
        var el = document.getElementById(id);
        return el ? String(el.value || "").trim() : "";
    }

    function readCart() {
        try {
            var list = JSON.parse(localStorage.getItem("cart"));
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    // Perkecil gambar bukti pembayaran
    function compress(file, done) {
        var reader = new FileReader();
        reader.onload = function () {
            var img = new Image();
            img.onload = function () {
                var scale = Math.min(1, MAX_SIZE / Math.max(img.width, img.height));
                var canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                var ctx = canvas.getContext("2d");
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                done(canvas.toDataURL("image/jpeg", QUALITY));
            };
            img.onerror = function () { done(null); };
            img.src = reader.result;
        };
        reader.onerror = function () { done(null); };
        reader.readAsDataURL(file);
    }

    function setStatus(text, isError) {
        var nodes = document.querySelectorAll(".proof-status");
        for (var i = 0; i < nodes.length; i++) {
            nodes[i].textContent = text;
            nodes[i].classList.toggle("is-error", !!isError);
        }
    }

    function bindProofInputs() {
        var inputs = document.querySelectorAll(".proof-input");
        for (var i = 0; i < inputs.length; i++) {
            inputs[i].addEventListener("change", function (e) {
                var file = e.target.files && e.target.files[0];
                if (!file) return;
                if (!/^image\//.test(file.type)) {
                    proof = null; proofName = "";
                    setStatus("File harus berupa gambar (JPG/PNG).", true);
                    e.target.value = "";
                    return;
                }
                setStatus("Memproses gambar...", false);
                compress(file, function (dataUrl) {
                    if (!dataUrl) {
                        proof = null; proofName = "";
                        setStatus("Gambar tidak dapat dibaca. Coba file lain.", true);
                        return;
                    }
                    proof = dataUrl;
                    proofName = file.name;
                    setStatus("Bukti terlampir: " + file.name, false);
                });
            });
        }
    }

    // Dipanggil oleh completePayment(); mengembalikan ID pesanan yang dipakai
    function saveOrder(orderId, method) {
        var Store = global.SweetiisStore;
        if (!Store) return orderId;

        var input = {
            id: orderId,
            customer: {
                name: value("fullName"),
                phone: value("phoneNumber"),
                address: value("address")
            },
            items: readCart().map(function (item) {
                return {
                    productId: item.productId || null,
                    name: item.name,
                    price: item.price,
                    qty: item.qty,
                    image: item.image
                };
            }),
            method: method,
            proof: proof,
            proofName: proofName
        };

        var result = Store.createOrder(input);
        if (!result.ok && proof) {
            // Penyimpanan penuh: simpan pesanan tanpa gambar bukti
            input.proof = null;
            input.proofName = proofName + " (tidak tersimpan: penyimpanan penuh)";
            result = Store.createOrder(input);
        }
        if (!result.ok) {
            if (global.console) console.warn("Pesanan tidak tersimpan:", result.error);
            return orderId;
        }
        return result.order.id;
    }

    global.SweetiisCheckout = { saveOrder: saveOrder };

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindProofInputs);
    else bindProofInputs();
})(window);
