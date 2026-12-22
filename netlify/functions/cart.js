// Groove Galleria cart: remembers items in the browser and shows a floating cart button.
(function () {
  var KEY = 'gg_cart';
  var MAX_QTY = 10;

  function read() {
    try {
      var c = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(c) ? c.filter(function (i) { return i && i.id && i.qty > 0; }) : [];
    } catch (e) { return []; }
  }
  function write(cart) {
    try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch (e) {}
    render();
    window.dispatchEvent(new CustomEvent('gg-cart-changed'));
  }
  function count(cart) { return cart.reduce(function (n, i) { return n + i.qty; }, 0); }

  var api = {
    get: read,
    count: function () { return count(read()); },
    add: function (id, qty) {
      id = String(id); qty = qty || 1;
      var cart = read();
      var item = cart.find(function (i) { return i.id === id; });
      if (item) item.qty = Math.min(MAX_QTY, item.qty + qty);
      else cart.push({ id: id, qty: Math.min(MAX_QTY, qty) });
      write(cart);
      toast('Added to cart');
    },
    setQty: function (id, qty) {
      id = String(id);
      var cart = read().map(function (i) { return i.id === id ? { id: id, qty: Math.max(1, Math.min(MAX_QTY, qty)) } : i; });
      write(cart);
    },
    remove: function (id) {
      id = String(id);
      write(read().filter(function (i) { return i.id !== id; }));
    },
    clear: function () { write([]); }
  };
  window.GGCart = api;

  // Floating button
  var btn, badge, toastEl, toastTimer;
  function build() {
    if (btn) return;
    var css = document.createElement('style');
    css.textContent =
      '#gg-cart{position:fixed;right:18px;bottom:18px;z-index:9999;width:60px;height:60px;border-radius:50%;background:#111;color:#fff;' +
      'display:none;align-items:center;justify-content:center;box-shadow:0 6px 18px rgba(0,0,0,.3);text-decoration:none}' +
      '#gg-cart svg{width:28px;height:28px}' +
      '#gg-cart .gg-badge{position:absolute;top:-4px;right:-4px;min-width:24px;height:24px;padding:0 6px;border-radius:12px;background:#e0245e;color:#fff;' +
      'font:700 13px/24px system-ui,sans-serif;text-align:center;box-sizing:border-box}' +
      '#gg-toast{position:fixed;left:50%;bottom:92px;transform:translateX(-50%);background:#111;color:#fff;padding:.6rem 1rem;border-radius:999px;' +
      'font:600 14px system-ui,sans-serif;z-index:9999;opacity:0;pointer-events:none;transition:opacity .2s}' +
      '#gg-toast.show{opacity:1}';
    document.head.appendChild(css);

    btn = document.createElement('a');
    btn.id = 'gg-cart';
    btn.href = 'checkout.html';
    btn.setAttribute('aria-label', 'View cart');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h8.1a2 2 0 0 0 2-1.5L21 8H6"/></svg>';
    badge = document.createElement('span');
    badge.className = 'gg-badge';
    btn.appendChild(badge);
    document.body.appendChild(btn);

    toastEl = document.createElement('div');
    toastEl.id = 'gg-toast';
    document.body.appendChild(toastEl);
  }
  function render() {
    build();
    var n = count(read());
    badge.textContent = n;
    // Hide on the checkout page itself and when the cart is empty.
    var onCheckout = /checkout\.html/.test(location.pathname);
    btn.style.display = (n > 0 && !onCheckout) ? 'flex' : 'none';
  }
  function toast(text) {
    build();
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1400);
  }

  window.addEventListener('storage', render); // other tabs
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
  else render();
})();
