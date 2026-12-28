(function () {
  function payload() {
    try { return JSON.parse(document.getElementById('flarum-json-payload').textContent) || {}; }
    catch (e) { return {}; }
  }
  function csrf() { return (payload().session || {}).csrfToken || ''; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function discussionId() {
    var m = window.location.pathname.match(/^\/d\/(\d+)(?:[-/]|$)/);
    return m ? parseInt(m[1], 10) : null;
  }
  // Active list filter from the URL: ?secondhand=sell|want|sold|onsale
  var FILTER_VALUES = ['sell', 'want', 'sold', 'onsale'];
  function activeFilter() {
    var v = new URLSearchParams(window.location.search).get('secondhand');
    return FILTER_VALUES.indexOf(v) !== -1 ? v : null;
  }

  var CSS = ''
    + '.sh-card{border:1px solid var(--control-bg,#e3e8ea);border-left:4px solid #a85a30;'
    + 'border-radius:8px;padding:10px 14px;margin:0 0 14px;background:var(--body-bg,#fff);color:var(--text-color,#222)}'
    + '.sh-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}'
    + '.sh-badge{background:#15803d;color:#fff;border-radius:4px;padding:1px 8px;font-size:13px;font-weight:600;white-space:nowrap}'
    + '.sh-badge-sold{background:#6b7280}'
    + '.sh-badge-want{background:#2563eb}'
    + '.sh-note{color:var(--muted-color,#888);font-size:13px}'
    + '.sh-spacer{flex:1}'
    + '.sh-btn{border:1px solid var(--control-bg,#d8dee2);background:transparent;color:var(--text-color,#222);'
    + 'border-radius:6px;padding:3px 10px;font-size:13px;cursor:pointer;white-space:nowrap}'
    + '.sh-btn:hover{border-color:#a85a30;color:#a85a30}'
    + '.sh-list-badge{background:#15803d;color:#fff;border-radius:4px;padding:0 6px;font-size:12px;'
    + 'font-weight:600;margin-left:6px;white-space:nowrap;vertical-align:middle}'
    + '.sh-list-badge-sold{background:#6b7280}'
    + '.sh-list-badge-want{background:#2563eb}'
    + '.sh-filter-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 12px}'
    + '.sh-filter-bar a{border:1px solid var(--control-bg,#d8dee2);border-radius:999px;padding:3px 14px;'
    + 'font-size:14px;color:var(--text-color,#222);text-decoration:none;white-space:nowrap}'
    + '.sh-filter-bar a:hover{border-color:#a85a30;color:#a85a30}'
    + '.sh-filter-bar a.sh-active{background:#a85a30;border-color:#a85a30;color:#fff;font-weight:600}';
  function injectCss() {
    if (document.getElementById('sh-css')) return;
    var style = document.createElement('style');
    style.id = 'sh-css';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function api(method, path, body) {
    var opts = { method: method, headers: {}, credentials: 'same-origin' };
    if (method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      opts.headers['X-CSRF-Token'] = csrf();
      opts.body = JSON.stringify(body || {});
    }
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) {
          var msg = (j.errors && j.errors[0] && j.errors[0].detail) || ('请求失败（' + r.status + '）');
          throw new Error(msg);
        }
        return j.data || {};
      });
    });
  }

  // ---- config ----
  var config = null;
  var configLoading = false;
  function loadConfig() {
    if (config || configLoading) return;
    configLoading = true;
    api('GET', '/api/hooey/secondhand-config').then(function (d) { config = d; })
      .catch(function () { config = { enabled: false }; })
      .then(function () { configLoading = false; tick(); });
  }
  function onSecondhandPage() {
    if (!config || config.enabled === false || !config.tag_slug) return false;
    return window.location.pathname === '/t/' + config.tag_slug
      || window.location.pathname.indexOf('/t/' + config.tag_slug + '/') === 0;
  }

  // When ?secondhand=sold|onsale is in the URL, add the matching
  // server-side filter to discussion-list API requests (load more,
  // sort changes), so pagination stays correct. The preloaded first
  // page is narrowed by hiding non-matching items in decorateList().
  function installFetchFilter() {
    if (window.__shFetchWrapped || typeof window.fetch !== 'function') return;
    window.__shFetchWrapped = true;
    var original = window.fetch;
    window.fetch = function (input, opts) {
      try {
        var filter = activeFilter();
        var method = (opts && opts.method) || (input && input.method) || 'GET';
        var urlText = typeof input === 'string' ? input : (input && input.url) || '';
        if (filter && String(method).toUpperCase() === 'GET' && urlText) {
          var url = new URL(urlText, window.location.origin);
          if (/\/api\/discussions$/.test(url.pathname) && !url.searchParams.has('filter[secondhand]')) {
            url.searchParams.set('filter[secondhand]', filter);
            if (typeof input === 'string') input = url.pathname + url.search;
            else if (typeof Request !== 'undefined' && input instanceof Request) input = new Request(url.toString(), input);
            else input = url.toString();
          }
        }
      } catch (e) { /* never break the page over filtering */ }
      return original.apply(this, arguments.length > 1 ? [input, opts] : [input]);
    };
  }

  // ---- discussion page card ----
  var currentId = null;
  var loadingId = null;
  var data = null;

  function anchor() {
    return document.querySelector('.DiscussionPage-stream .PostStream')
      || document.querySelector('.PostStream')
      || document.querySelector('.DiscussionPage-stream');
  }
  function removeCard() {
    var el = document.getElementById('sh-root');
    if (el) el.remove();
  }

  function badgeHtml(status, label) {
    return '<span class="sh-badge sh-badge-' + esc(status) + '">' + esc(label) + '</span>';
  }
  function markBtn(kind, label) {
    return '<button type="button" class="sh-btn sh-mark" data-kind="' + kind + '">' + label + '</button>';
  }

  function cardHtml() {
    var html = '<div class="sh-card"><div class="sh-head">'
      + badgeHtml(data.status, data.status_label);
    if (data.sold && data.sold_at) {
      html += '<span class="sh-note">' + esc(data.sold_at) + ' 标记已售</span>';
    }
    html += '<span class="sh-spacer"></span>';
    if (data.can_mark) {
      if (!data.sold) {
        html += data.status === 'want' ? markBtn('sell', '改回出售') : markBtn('want', '标记求购');
      }
      html += '<button type="button" class="sh-btn" id="sh-toggle">'
        + (data.sold ? '改回出售' : '标记已售') + '</button>';
    }
    return html + '</div></div>';
  }

  function render() {
    var id = discussionId();
    if (!id || !data || data.discussion_id !== id || data.enabled === false || !data.board) {
      removeCard();
      return;
    }
    var host = anchor();
    if (!host) return;

    var root = document.getElementById('sh-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'sh-root';
      host.parentNode.insertBefore(root, host);
    } else if (host.parentNode && (root.parentNode !== host.parentNode
        || (root.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_PRECEDING))) {
      // Only move when not already before host. Several plugin cards
      // share this anchor; each insisting on being immediately before
      // it makes them re-insert each other via MutationObserver in a
      // tight loop that freezes the page.
      host.parentNode.insertBefore(root, host);
    }
    var html = cardHtml();
    if (root.dataset.html !== html) {
      root.innerHTML = html;
      root.dataset.html = html;
      bindCard(id);
    }
  }

  function bindCard(id) {
    var btn = document.getElementById('sh-toggle');
    if (btn) btn.addEventListener('click', function () {
      var toSold = !data.sold;
      if (!window.confirm(toSold ? '把这个帖子标记为已售？' : '把这个帖子改回出售？')) return;
      api('POST', '/api/hooey/secondhand/' + id + '/toggle', { sold: toSold })
        .then(function (d) { data = d; render(); })
        .catch(function (e) { window.alert(e.message); });
    });
    document.querySelectorAll('#sh-root .sh-mark').forEach(function (b) {
      b.addEventListener('click', function () {
        api('POST', '/api/hooey/secondhand/' + id + '/mark', { kind: b.dataset.kind })
          .then(function (d) { data = d; render(); })
          .catch(function (e) { window.alert(e.message); });
      });
    });
  }

  function load(id) {
    if (loadingId === id) return;
    loadingId = id;
    api('GET', '/api/hooey/secondhand/' + id).then(function (d) {
      if (discussionId() !== id) return;
      data = d;
      currentId = id;
      render();
    }).catch(function () {
      if (discussionId() === id) removeCard();
    }).then(function () {
      if (loadingId === id) loadingId = null;
    });
  }

  // ---- list badges + first-page filter narrowing ----
  var listLoading = false;
  var autoLoadClicks = 0;
  var autoLoadAtCount = -1;

  function applyFilterVisibility() {
    var filter = activeFilter();
    if (!filter || !onSecondhandPage()) return;
    var visible = 0;
    var decorated = 0;
    document.querySelectorAll('.DiscussionListItem[data-id]').forEach(function (el) {
      if (!el.dataset.shStatus) return;
      decorated++;
      var match = el.dataset.shStatus === filter
        || (filter === 'onsale' && (el.dataset.shStatus === 'sell' || el.dataset.shStatus === 'want'));
      el.style.display = match ? '' : 'none';
      if (match) visible++;
    });
    // Preloaded first page may contain no match while more exist:
    // pull the next (server-filtered) page automatically, bounded.
    if (decorated > 0 && visible === 0 && autoLoadClicks < 10) {
      var total = document.querySelectorAll('.DiscussionListItem[data-id]').length;
      if (total === autoLoadAtCount) return;
      var btn = document.querySelector('.DiscussionList-loadMore button')
        || document.querySelector('.DiscussionList-loadMore');
      if (btn) {
        autoLoadAtCount = total;
        autoLoadClicks++;
        btn.click();
      }
    }
  }

  function decorateList() {
    if (listLoading) return;
    var items = [];
    document.querySelectorAll('.DiscussionListItem[data-id]').forEach(function (el) {
      if (!el.dataset.shDone) items.push(el);
    });
    if (!items.length) { applyFilterVisibility(); return; }
    listLoading = true;
    var ids = items.map(function (el) { return el.dataset.id; }).join(',');
    api('GET', '/api/hooey/secondhand-list?ids=' + encodeURIComponent(ids)).then(function (d) {
      var map = d.items || {};
      items.forEach(function (el) {
        el.dataset.shDone = '1';
        var info = map[el.dataset.id];
        el.dataset.shStatus = info ? (info.status || (info.sold ? 'sold' : 'sell')) : 'none';
        if (!info || !info.label) return;
        if (info.status === 'sell' && d.show_onsale_badge === false) return;
        var title = el.querySelector('.DiscussionListItem-title');
        if (!title || title.querySelector('.sh-list-badge')) return;
        title.insertAdjacentHTML('beforeend', '<span class="sh-list-badge sh-list-badge-'
          + esc(info.status) + '">' + esc(info.label) + '</span>');
      });
    }).catch(function () {
      items.forEach(function (el) { el.dataset.shDone = '1'; el.dataset.shStatus = 'none'; });
    }).then(function () {
      listLoading = false;
      applyFilterVisibility();
    });
  }

  // ---- filter bar on the secondhand tag page ----
  function filterBar() {
    var existing = document.getElementById('sh-filter-bar');
    if (!onSecondhandPage() || !config.show_filter_bar) {
      if (existing) existing.remove();
      return;
    }
    var list = document.querySelector('.DiscussionList');
    if (!list) return;
    var filter = activeFilter();
    function href(value) {
      var params = new URLSearchParams(window.location.search);
      if (value) params.set('secondhand', value);
      else params.delete('secondhand');
      var qs = params.toString();
      return window.location.pathname + (qs ? '?' + qs : '');
    }
    function count(n) { return typeof n === 'number' ? '（' + n + '）' : ''; }
    function tab(value, label, n) {
      return '<a href="' + esc(href(value)) + '"' + (filter === value ? ' class="sh-active"' : '') + '>'
        + label + count(n) + '</a>';
    }
    var html = tab(null, '全部', config.total_count)
      + tab('sell', '出售', config.sell_count)
      + tab('want', '求购', config.want_count)
      + tab('sold', '已售', config.sold_count);
    if (!existing) {
      existing = document.createElement('div');
      existing.id = 'sh-filter-bar';
      existing.className = 'sh-filter-bar';
      list.parentNode.insertBefore(existing, list);
    } else if (list.parentNode && (existing.parentNode !== list.parentNode
        || (existing.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING))) {
      list.parentNode.insertBefore(existing, list);
    }
    if (existing.dataset.html !== html) {
      existing.innerHTML = html;
      existing.dataset.html = html;
    }
  }

  function tick() {
    var id = discussionId();
    if (!id) {
      if (currentId !== null) { currentId = null; data = null; removeCard(); }
    } else if (id !== currentId) {
      data = null;
      removeCard();
      load(id);
    } else {
      render();
    }
    if (!config) loadConfig();
    decorateList();
    filterBar();
  }

  function init() {
    injectCss();
    installFetchFilter();
    loadConfig();
    tick();
    new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
module.exports = {};
