// Presentation only: token strip, nav state, mobile menu and the decorative
// hero lines. Nothing here reads prices, balances or touches the wallet.
(function () {
  'use strict';
  var L = window.SottoLib, M = window.SottoMarks;
  var $ = function (id) { return document.getElementById(id); };

  var strip = $('strip');
  if (strip && L && M) {
    var items = L.TOKENS.concat([L.USDG]).map(function (t) {
      return '<span class="it">' + M.badge(t.symbol, 40) + t.symbol + '</span>';
    }).join('');
    // Two copies so the marquee loops without a gap; the copy is hidden from screen readers.
    strip.innerHTML = items + '<span class="it-copy" aria-hidden="true" style="display:contents">' + items + '</span>';
  }

  // Token marks next to rows that app.js renders. Only adds images; never
  // changes row data, click handlers or the order form.
  function addMark(td, sym, size) {
    if (!M || !td || td.querySelector('.tk')) return;
    var wrap = document.createElement('div'); wrap.className = 'tkcell';
    var inner = document.createElement('div');
    while (td.firstChild) inner.appendChild(td.firstChild);
    wrap.innerHTML = M.badge(sym, size); wrap.appendChild(inner); td.appendChild(wrap);
  }
  function markRows(root, size) {
    if (!root) return;
    root.querySelectorAll('tr').forEach(function (tr) {
      var td = tr.cells && tr.cells[0], sym = td && td.querySelector('.sym');
      if (sym) addMark(td, sym.textContent.trim(), size);
    });
  }
  function markPanel() {
    var t = $('panelTitle'), m = $('panelMark');
    if (!t || !m || !M) return;
    var sym = t.textContent.replace(/^(Buy|Sell)\s+/, '').trim();
    m.innerHTML = /^[A-Z.]{2,6}$/.test(sym) ? M.badge(sym, 40) : '';
  }
  if (window.MutationObserver) {
    var rows = $('marketRows'), port = $('portfolioBody'), title = $('panelTitle');
    if (rows) new MutationObserver(function () { markRows(rows, 36); }).observe(rows, { childList: true });
    if (port) new MutationObserver(function () { markRows(port, 32); }).observe(port, { childList: true });
    if (title) new MutationObserver(markPanel).observe(title, { childList: true, characterData: true, subtree: true });
  }
  markRows($('marketRows'), 36); markRows($('portfolioBody'), 32); markPanel();

  // Custom token picker and slippage chips. They only drive the original
  // <select> elements (value + change event), so app.js logic is untouched.
  var sel = $('tokenSel'), slip = $('slipSel');
  var CHEV = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  function tokenBySym(sym) { return L && L.TOKENS.filter(function (t) { return t.symbol === sym; })[0]; }
  function refMid(sym) {
    var row = document.querySelector('#marketRows tr[data-sym="' + sym + '"] .px');
    return row ? row.textContent.trim() : '';
  }
  if (sel && L && M) {
    sel.classList.add('native-hidden'); sel.setAttribute('tabindex', '-1'); sel.setAttribute('aria-hidden', 'true');
    var pick = document.createElement('button');
    pick.type = 'button'; pick.id = 'tkPick'; pick.className = 'tkpick';
    pick.setAttribute('aria-haspopup', 'dialog');
    sel.parentNode.insertBefore(pick, sel.nextSibling);
    var lab = document.querySelector('label[for="tokenSel"]'); if (lab) lab.setAttribute('for', 'tkPick');
    var renderPick = function () {
      var t = tokenBySym(sel.value) || L.TOKENS[0];
      pick.innerHTML = M.badge(t.symbol, 36) + '<span class="tp-t"><b>' + t.symbol + '</b><small>' + t.name + '</small></span>' + CHEV;
      pick.setAttribute('aria-label', 'Stock token: ' + t.symbol + ', ' + t.name + '. Change token');
    };
    renderPick();
    var sh = document.createElement('div'); sh.id = 'tkSheet'; sh.className = 'sheetbk';
    sh.innerHTML = '<div class="sheetc" role="dialog" aria-modal="true" aria-label="Select a stock token">' +
      '<div class="sh-h"><h3>Select a token</h3><button type="button" class="sh-x" aria-label="Close">&times;</button></div>' +
      '<label class="sh-s"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="text" placeholder="Search name or ticker" aria-label="Search tokens" autocomplete="off"></label>' +
      '<div class="sh-l" role="listbox"></div></div>';
    document.body.appendChild(sh);
    var list = sh.querySelector('.sh-l'), q = sh.querySelector('input');
    var fill = function () {
      var term = q.value.trim().toLowerCase();
      var items = L.TOKENS.filter(function (t) { return !term || t.symbol.toLowerCase().indexOf(term) >= 0 || t.name.toLowerCase().indexOf(term) >= 0; });
      list.innerHTML = items.map(function (t) {
        var on = t.symbol === sel.value, mid = refMid(t.symbol);
        return '<button type="button" role="option" aria-selected="' + on + '" class="sh-i' + (on ? ' on' : '') + '" data-sym="' + t.symbol + '">' +
          M.badge(t.symbol, 38) + '<span class="tp-t"><b>' + t.symbol + '</b><small>' + t.name + '</small></span>' +
          '<span class="sh-r">' + (mid ? '<b>' + mid + '</b>' : '') + '<small>cap ' + t.capUsdg + ' USDG</small></span></button>';
      }).join('') || '<p class="sh-e">No token found</p>';
    };
    var open = function () { fill(); q.value = ''; fill(); sh.classList.add('show'); document.body.style.overflow = 'hidden'; setTimeout(function () { if (window.innerWidth > 640) q.focus(); }, 50); };
    var close = function () { sh.classList.remove('show'); document.body.style.overflow = ''; pick.focus(); };
    pick.addEventListener('click', open);
    q.addEventListener('input', fill);
    sh.addEventListener('click', function (e) {
      if (e.target === sh || e.target.closest('.sh-x')) return close();
      var it = e.target.closest('.sh-i'); if (!it) return;
      if (sel.value !== it.dataset.sym) { sel.value = it.dataset.sym; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      renderPick(); close();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sh.classList.contains('show')) close(); });
    var title = $('panelTitle');
    if (title && window.MutationObserver) new MutationObserver(renderPick).observe(title, { childList: true, characterData: true, subtree: true });
  }
  if (slip) {
    slip.classList.add('native-hidden'); slip.setAttribute('tabindex', '-1'); slip.setAttribute('aria-hidden', 'true');
    var chips = document.createElement('div'); chips.className = 'chips3'; chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Slippage tolerance');
    chips.innerHTML = [].map.call(slip.options, function (o) {
      return '<button type="button" data-v="' + o.value + '" aria-pressed="' + (o.value === slip.value) + '">' + o.textContent + '</button>';
    }).join('');
    slip.parentNode.insertBefore(chips, slip.nextSibling);
    var slab = document.querySelector('label[for="slipSel"]'); if (slab) slab.removeAttribute('for');
    chips.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      slip.value = b.dataset.v; slip.dispatchEvent(new Event('change', { bubbles: true }));
      [].forEach.call(chips.children, function (c) { c.setAttribute('aria-pressed', String(c === b)); });
    });
  }

  var nav = $('nav');
  var onScroll = function () { nav.classList.toggle('scrolled', window.scrollY > 8); };
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // Reveal sections as they scroll into view.
  var rv = document.querySelectorAll('.rv');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    rv.forEach(function (el) { io.observe(el); });
  } else rv.forEach(function (el) { el.classList.add('in'); });

  var burger = $('burger'), mnav = $('mnav');
  if (burger && mnav) {
    burger.addEventListener('click', function () {
      mnav.style.top = Math.max(0, nav.getBoundingClientRect().bottom) + 'px';
      var open = mnav.classList.toggle('open');
      burger.setAttribute('aria-expanded', String(open));
    });
    mnav.addEventListener('click', function (e) {
      if (e.target.closest('a')) { mnav.classList.remove('open'); burger.setAttribute('aria-expanded', 'false'); }
    });
  }

  // Decorative drifting lines behind the hero. Generated shapes, not prices.
  var cv = $('aur');
  if (!cv || !cv.getContext) return;
  var x = cv.getContext('2d'), W = 0, H = 0, dpr = 1;
  var resize = function () { dpr = window.devicePixelRatio || 1; W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; };
  resize();
  if (window.ResizeObserver) new ResizeObserver(resize).observe(cv); else window.addEventListener('resize', resize);
  var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches;
  var seed = 7;
  var rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  var lines = [];
  for (var k = 0; k < 7; k++) {
    var a = [], v = 0.5, n = 110;
    for (var i = 0; i < n; i++) { v += (rnd() - 0.48) * 0.09; v = Math.max(0, Math.min(1, v)); a.push(v); }
    for (var j = 0; j < 12; j++) a[n - 12 + j] = a[n - 12 + j] + (a[0] - a[n - 12 + j]) * (j + 1) / 12; // loop seamlessly
    lines.push(a);
  }
  function frame(t) {
    if (W && cv.getBoundingClientRect().bottom > 0) {
      x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
      lines.forEach(function (a, idx) {
        var n = a.length, band = H * 0.34, y0 = H * 0.2 + idx * (H * 0.62 / lines.length);
        var off = reduced ? 0 : (t * 0.004 * (1 + idx * 0.15)) % W;
        x.beginPath();
        for (var r = -1; r <= 1; r++) for (var i = 0; i < n; i++) {
          var px = i * W / (n - 1) + off + r * W, py = y0 + band * (1 - a[i]) - band / 2;
          if (i === 0 && r === -1) x.moveTo(px, py); else x.lineTo(px, py);
        }
        x.strokeStyle = idx === 0 ? 'rgba(42,68,214,.28)' : 'rgba(17,17,16,.075)';
        x.lineWidth = idx === 0 ? 1.4 : 1; x.stroke();
      });
    }
    if (!reduced) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
