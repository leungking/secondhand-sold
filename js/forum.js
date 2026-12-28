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
  // Active list filter from the URL:
  // ?secondhand=sell|want|sold|onsale (secondhand board) or
  // ?secondhand=lost|found|claimed (lost-and-found board)
  var FILTER_VALUES = ['sell', 'want', 'sold', 'onsale', 'lost', 'found', 'claimed'];
  function activeFilter() {
    var v = new URLSearchParams(window.location.search).get('secondhand');
    return FILTER_VALUES.indexOf(v) !== -1 ? v : null;
  }

  var CSS = ''
    + '.sh-card{border:1px solid var(--control-bg,#e3e8ea);border-left:4px solid #a85a30;'
    + 'border-radius:8px;padding:10px 14px;margin:0 0 14px;background:var(--body-bg,#fff);color:var(--text-color,#222)}'
    + '.sh-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}'
    + '.sh-badge{background:#15803d;color:#fff;border-radius:4px;padding:1px 8px;font-size:13px;font-weight:600;white-space:nowrap}'
    + '.sh-badge-sold,.sh-badge-claimed{background:#6b7280}'
    + '.sh-badge-want{background:#2563eb}'
    + '.sh-badge-lost{background:#dc2626}'
    + '.sh-badge-found{background:#15803d}'
    + '.sh-badge-series{background:#74568c}'
    + '.sh-note{color:var(--muted-color,#888);font-size:13px}'
    + '.sh-spacer{flex:1}'
    + '.sh-btn{border:1px solid var(--control-bg,#d8dee2);background:transparent;color:var(--text-color,#222);'
    + 'border-radius:6px;padding:3px 10px;font-size:13px;cursor:pointer;white-space:nowrap}'
    + '.sh-btn:hover{border-color:#a85a30;color:#a85a30}'
    + '.sh-list-badge{background:#15803d;color:#fff;border-radius:4px;padding:0 6px;font-size:12px;'
    + 'font-weight:600;margin-left:6px;white-space:nowrap;vertical-align:middle}'
    + '.sh-list-badge-sold,.sh-list-badge-claimed{background:#6b7280}'
    + '.sh-list-badge-want{background:#2563eb}'
    + '.sh-list-badge-lost{background:#dc2626}'
    + '.sh-list-badge-found{background:#15803d}'
    + '.sh-list-badge-series{background:#74568c}'
    + '.sh-series-list{margin-top:8px;font-size:14px;line-height:1.9}'
    + '.sh-series-list a{color:var(--text-color,#222);text-decoration:none}'
    + '.sh-series-list a:hover{color:#74568c}'
    + '.sh-series-current{font-weight:700}'
    + '.sh-series-nav{display:flex;gap:16px;margin-top:6px;font-size:14px}'
    + '.sh-series-nav a{color:#74568c;text-decoration:none;white-space:nowrap}'
    + '.sh-form-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}'
    + '.sh-input{border:1px solid var(--control-bg,#d8dee2);border-radius:6px;padding:5px 8px;font-size:14px;'
    + 'background:var(--body-bg,#fff);color:var(--text-color,#222);max-width:100%}'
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
  function onSlugPage(slug) {
    if (!slug) return false;
    return window.location.pathname === '/t/' + slug
      || window.location.pathname.indexOf('/t/' + slug + '/') === 0;
  }
  // Which filterable board page we are on: 'secondhand' | 'lost' | null
  function boardPage() {
    if (!config || config.enabled === false) return null;
    if (onSlugPage(config.tag_slug)) return 'secondhand';
    if (config.lost_enabled && onSlugPage(config.lost_tag_slug)) return 'lost';
    return null;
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

  function secondhandCardHtml() {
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

  function lostCardHtml() {
    if (!data.status && !data.can_mark) return '';
    var html = '<div class="sh-card"><div class="sh-head">';
    if (data.status) html += badgeHtml(data.status, data.status_label);
    else html += '<span class="sh-note">失物招领标记</span>';
    html += '<span class="sh-spacer"></span>';
    if (data.can_mark) {
      if (data.status !== 'lost') html += markBtn('lost', '标记失物');
      if (data.status !== 'found') html += markBtn('found', '标记招领');
      if (data.status && data.status !== 'claimed') html += markBtn('claimed', '已认领');
      if (data.status) html += markBtn('none', '取消标记');
    }
    return html + '</div></div>';
  }

  function seriesCardHtml() {
    var s = data.series || {};
    if (!s.name && !data.can_mark) return '';
    var html = '<div class="sh-card"><div class="sh-head">';
    if (s.name) {
      html += badgeHtml('series', '连载')
        + '<span><b>' + esc(s.name) + '</b> · 第' + esc(s.episode) + '期</span>';
    } else {
      html += '<span class="sh-note">装修连载</span>';
    }
    html += '</div>';
    if (s.name && s.siblings && s.siblings.length > 1) {
      html += '<div class="sh-series-list">' + s.siblings.map(function (it) {
        var text = '第' + it.episode + '期 ' + esc(it.title);
        return it.current
          ? '<div class="sh-series-current">' + text + '（本期）</div>'
          : '<div><a href="/d/' + it.id + '-' + esc(it.slug || '') + '">' + text + '</a></div>';
      }).join('') + '</div>';
      var byId = {};
      s.siblings.forEach(function (it) { byId[it.id] = it; });
      html += '<div class="sh-series-nav">';
      if (s.prev_id && byId[s.prev_id]) {
        html += '<a href="/d/' + s.prev_id + '-' + esc(byId[s.prev_id].slug || '') + '">← 上一期</a>';
      }
      if (s.next_id && byId[s.next_id]) {
        html += '<a href="/d/' + s.next_id + '-' + esc(byId[s.next_id].slug || '') + '">下一期 →</a>';
      }
      html += '</div>';
    }
    if (data.can_mark) {
      html += '<div class="sh-form-row">'
        + '<label class="sh-note">连载名 <input class="sh-input" id="sh-series-name" maxlength="60" size="16" '
        + 'placeholder="如 我家装修记" value="' + esc(s.name || '') + '"></label>'
        + '<label class="sh-note">期数 <input class="sh-input" id="sh-series-episode" type="number" min="1" max="9999" size="4" value="'
        + esc(s.episode || '') + '"></label>'
        + '<button type="button" class="sh-btn" id="sh-series-save">保存连载</button>'
        + (s.name ? '<button type="button" class="sh-btn" id="sh-series-clear">取消连载</button>' : '')
        + '</div>';
    }
    return html + '</div>';
  }

  function render() {
    var id = discussionId();
    if (!id || !data || data.discussion_id !== id || data.enabled === false || !data.board) {
      removeCard();
      return;
    }
    var host = anchor();
    if (!host) return;

    var html = data.board === 'secondhand' ? secondhandCardHtml()
      : data.board === 'lost' ? lostCardHtml()
      : seriesCardHtml();
    if (!html) { removeCard(); return; }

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
    var save = document.getElementById('sh-series-save');
    if (save) save.addEventListener('click', function () {
      var name = document.getElementById('sh-series-name').value.trim();
      var episode = parseInt(document.getElementById('sh-series-episode').value, 10);
      if (!name) { window.alert('请填写连载名。'); return; }
      if (!episode || episode < 1 || episode > 9999) { window.alert('期数不正确（1 到 9999）。'); return; }
      api('POST', '/api/hooey/secondhand/' + id + '/series', { name: name, episode: episode })
        .then(function (d) { data = d; render(); })
        .catch(function (e) { window.alert(e.message); });
    });
    var clear = document.getElementById('sh-series-clear');
    if (clear) clear.addEventListener('click', function () {
      if (!window.confirm('取消这个帖子的连载标记？')) return;
      api('POST', '/api/hooey/secondhand/' + id + '/series', { name: '', episode: null })
        .then(function (d) { data = d; render(); })
        .catch(function (e) { window.alert(e.message); });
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
    if (!filter || !boardPage()) return;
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

  // ---- filter bar on the secondhand / lost-and-found tag pages ----
  function filterBar() {
    var existing = document.getElementById('sh-filter-bar');
    var board = boardPage();
    if (!board || !config.show_filter_bar) {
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
    var html = board === 'lost'
      ? tab(null, '全部', config.lost_total_count)
        + tab('lost', '失物', config.lost_count)
        + tab('found', '招领', config.found_count)
        + tab('claimed', '已认领', config.claimed_count)
      : tab(null, '全部', config.total_count)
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
