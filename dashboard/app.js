// Token Launch Radar — the page. Everything it shows comes from window.RADAR, the data.js that
// main.ts writes beside dashboard/ from the same board board.json carries: the board, one detail
// view per protocol with the model's own multipliers and the farm plan, filters, sortable
// columns, and the already-trading set the radar sets aside. No network, no fetch.
(function () {
  'use strict';
  var D = window.RADAR;
  var app = document.getElementById('app');
  if (!D || !app) return;

  var usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFmt.format(n);
  }
  function pct(n) {
    if (n === null || n === undefined) return 'n/a';
    return (n > 0 ? '+' : '') + Number(n).toFixed(1) + '%';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'untracked';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30.4) + ' mo';
    return days + ' days';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state, mirrored in the location hash so a view can be linked or captured as it stands
  function readHash() {
    var s = { tab: 'board', q: '', cat: 'all', chain: 'all', watch: false, sort: 'rank', dir: 1, p: null };
    var h = location.hash.replace(/^#/, '');
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      if (kv.length !== 2) return;
      var k = kv[0], v = decodeURIComponent(kv[1]);
      if (k === 'tab' && (v === 'board' || v === 'live')) s.tab = v;
      if (k === 'q') s.q = v;
      if (k === 'cat') s.cat = v;
      if (k === 'chain') s.chain = v;
      if (k === 'watch') s.watch = v === '1';
      if (k === 'sort') s.sort = v;
      if (k === 'dir') s.dir = v === '-1' ? -1 : 1;
      if (k === 'p') s.p = v;
    });
    return s;
  }
  var state = readHash();
  function writeHash() {
    var parts = [];
    if (state.tab !== 'board') parts.push('tab=' + state.tab);
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.cat !== 'all') parts.push('cat=' + encodeURIComponent(state.cat));
    if (state.chain !== 'all') parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.watch) parts.push('watch=1');
    if (state.sort !== 'rank') parts.push('sort=' + state.sort, 'dir=' + state.dir);
    if (state.p) parts.push('p=' + encodeURIComponent(state.p));
    history.replaceState(null, '', '#' + parts.join('&'));
  }

  // ---- header: the snapshot's own counts, and the model stated in one line
  var stats = document.getElementById('stats');
  stats.innerHTML =
    stat(D.protocols_scanned, 'protocols scanned') +
    stat(D.watchlist_size + ' / ' + D.watchlist_size, 'watchlist covered') +
    stat(D.board_size, 'rows on the board') +
    stat(D.early_size, 'early finds') +
    stat(D.as_of, 'snapshot date');
  function stat(v, label) { return '<div class="stat"><b>' + esc(v) + '</b><span>' + esc(label) + '</span></div>'; }

  var m = D.model;
  document.getElementById('model-strip').innerHTML =
    '<b>How a value is made (' + esc(D.model_version) + '):</b> ' +
    '<span class="formula">implied = TVL x peer multiple x growth x maturity x scale x ' + m.launch_haircut + '</span> — ' +
    'the peer multiple is the median market-cap / TVL of the same category\u2019s trading protocols ' +
    '(global median ' + D.global_peer_multiple + 'x where a category has too few peers); growth follows the 7-day TVL change, ' +
    'maturity the time tracked with no token, scale the protocol\u2019s size. Every figure comes from the snapshot; no name is scored by hand.';

  var tabs = document.getElementById('tabs');
  tabs.addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-tab]');
    if (!b) return;
    state.tab = b.getAttribute('data-tab');
    state.p = null;
    writeHash();
    render();
  });

  var categories = [];
  var chains = [];
  D.rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) < 0) categories.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  categories.sort(); chains.sort();

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function sorted(rows) {
    var key = state.sort, dir = state.dir;
    var val = function (r) {
      if (key === 'tvl') return r.tvl_usd;
      if (key === 'change') return r.change_7d === null ? -Infinity : r.change_7d;
      if (key === 'age') return r.age_days === null ? -1 : r.age_days;
      if (key === 'implied') return r.implied_value_usd;
      return r.rank;
    };
    return rows.slice().sort(function (a, b) {
      var d = val(a) - val(b);
      if (d === 0) d = a.rank - b.rank;
      return d * dir;
    });
  }

  function boardView() {
    var rows = sorted(filtered());
    var html = '<div class="controls">' +
      '<label>Search<input type="search" id="f-q" placeholder="name or slug" value="' + esc(state.q) + '"></label>' +
      '<label>Category<select id="f-cat"><option value="all">All categories</option>' +
      categories.map(function (c) { return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label>Chain<select id="f-chain"><option value="all">All chains</option>' +
      chains.map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label class="check"><input type="checkbox" id="f-watch"' + (state.watch ? ' checked' : '') + '> Watchlist only</label>' +
      '<span class="count">' + rows.length + ' of ' + D.rows.length + ' protocols</span></div>';
    if (rows.length === 0) {
      html += '<div class="empty">No protocol on the board matches those filters.</div>';
      return html;
    }
    var th = function (label, key, cls) {
      var sortedCls = state.sort === key ? ' sorted' : '';
      var arrow = state.sort === key ? (state.dir === 1 ? ' \u25B2' : ' \u25BC') : '';
      return '<th class="' + (cls || '') + sortedCls + '" data-sort="' + key + '">' + label + arrow + '</th>';
    };
    html += '<table class="board"><thead><tr>' +
      th('#', 'rank', 'num') + '<th>Protocol</th><th>Category</th><th class="chains">Chains</th>' +
      th('TVL', 'tvl', 'num') + th('7d', 'change', 'num') + th('Age, no token', 'age', 'num') + th('Implied value', 'implied', 'num') +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="rank num">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' +
        (r.on_watchlist ? '<span class="badge">watchlist</span>' : '<span class="badge early">early find</span>') +
        '<br><span class="pslug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="chains">' + esc(r.chains.slice(0, 3).join(', ') || '—') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + ageText(r.age_days) + '</td>' +
        '<td class="num value">' + usd(r.implied_value_usd) + '</td></tr>';
    });
    html += '</tbody></table>';
    return html;
  }

  function detailView(r) {
    var mm = r.model;
    var mult = function (label, v) { return '<span class="mult"><small>' + label + '</small>' + v + '</span>'; };
    var op = '<span class="mult op">x</span>';
    var html = '<button type="button" class="backlink" id="d-back">&larr; Back to the board</button>' +
      '<section class="detail"><h2>' + esc(r.name) +
      (r.on_watchlist ? '<span class="badge">watchlist</span>' : '<span class="badge early">early find</span>') + '</h2>' +
      '<p class="sub">Rank #' + r.rank + ' of ' + D.board_size + ' &middot; ' + esc(r.category || 'Uncategorised') + ' &middot; records no token in the snapshot of ' + esc(D.as_of) + '</p>' +
      '<div class="detail-grid">' +
      '<div class="kv"><span>Implied value</span><b class="gold">' + usd(r.implied_value_usd) + '</b></div>' +
      '<div class="kv"><span>TVL</span><b>' + usd(r.tvl_usd) + '</b></div>' +
      '<div class="kv"><span>7-day TVL change</span><b>' + pct(r.change_7d) + '</b></div>' +
      '<div class="kv"><span>Tracked since</span><b>' + esc(r.listed_at || 'not recorded') + '</b></div>' +
      '<div class="kv"><span>Age with no token</span><b>' + ageText(r.age_days) + '</b></div>' +
      '<div class="kv"><span>Chains</span><b>' + esc(r.chains.join(', ') || 'none named') + '</b></div></div>' +
      '<h3>How the value is made</h3><div class="mult-row">' +
      mult('TVL', usd(r.tvl_usd)) + op +
      mult(mm.peer_is_category ? 'peer multiple (' + esc(r.category || 'category') + ')' : 'peer multiple (global)', mm.peer_multiple + 'x') + op +
      mult('growth', mm.growth_multiplier + 'x') + op +
      mult('maturity', mm.maturity_multiplier + 'x') + op +
      mult('scale', mm.scale_multiplier + 'x') + op +
      mult('launch haircut', mm.launch_haircut + 'x') +
      '<span class="mult op">=</span>' + mult('implied value', usd(r.implied_value_usd)) + '</div>' +
      '<h3>The farm plan</h3><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol></section>';
    return html;
  }

  function liveView() {
    var html = '<div class="controls"><span class="count">These protocols already trade a token: the radar shows the market\u2019s own value and never ranks them with its model. Their category medians are what price the board.</span></div>';
    html += '<table class="board"><thead><tr><th>Protocol</th><th>Category</th><th class="chains">Chains</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Market cap</th><th>Symbol</th></tr></thead><tbody>';
    D.live.forEach(function (r) {
      html += '<tr><td><span class="pname">' + esc(r.name) + '</span><br><span class="pslug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="chains">' + esc(r.chains.slice(0, 3).join(', ') || '—') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num value">' + usd(r.mcap_usd) + '</td>' +
        '<td>' + esc(r.symbol || '—') + '</td></tr>';
    });
    html += '</tbody></table>';
    return html;
  }

  function render() {
    tabs.querySelectorAll('.tab').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === state.tab);
    });
    var selected = state.p ? D.rows.find(function (r) { return r.slug === state.p; }) : null;
    if (state.tab === 'board' && selected) {
      app.innerHTML = detailView(selected);
      var back = document.getElementById('d-back');
      if (back) back.addEventListener('click', function () { state.p = null; writeHash(); render(); });
    } else if (state.tab === 'live') {
      app.innerHTML = liveView();
    } else {
      app.innerHTML = boardView();
      bindBoard();
    }
    app.setAttribute('aria-busy', 'false');
  }

  function bindBoard() {
    var q = document.getElementById('f-q');
    if (q) q.addEventListener('input', function () { state.q = q.value; writeHash(); refreshTable(); });
    var cat = document.getElementById('f-cat');
    if (cat) cat.addEventListener('change', function () { state.cat = cat.value; writeHash(); refreshTable(); });
    var chain = document.getElementById('f-chain');
    if (chain) chain.addEventListener('change', function () { state.chain = chain.value; writeHash(); refreshTable(); });
    var watch = document.getElementById('f-watch');
    if (watch) watch.addEventListener('change', function () { state.watch = watch.checked; writeHash(); refreshTable(); });
    app.querySelectorAll('th[data-sort]').forEach(function (thEl) {
      thEl.addEventListener('click', function () {
        var key = thEl.getAttribute('data-sort');
        if (state.sort === key) state.dir = state.dir === 1 ? -1 : 1;
        else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
        writeHash(); render();
      });
    });
    app.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        state.p = tr.getAttribute('data-slug');
        writeHash(); render();
        window.scrollTo(0, 0);
      });
    });
  }
  // Re-render only the table area on filter edits, keeping the search box's focus.
  function refreshTable() {
    var active = document.activeElement;
    var wasSearch = active && active.id === 'f-q';
    var pos = wasSearch ? active.selectionStart : null;
    render();
    if (wasSearch) {
      var again = document.getElementById('f-q');
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) { /* older engines */ } }
    }
  }

  window.addEventListener('hashchange', function () { state = readHash(); render(); });
  render();
})();
