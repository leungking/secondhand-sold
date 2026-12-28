const fs = require('fs');
const { JSDOM } = require('jsdom');
const code = fs.readFileSync(__dirname + '/../js/forum.js', 'utf8');

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'ok   ' : 'FAIL ') + name);
  if (!cond) failures++;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CONFIG = { enabled: true, tag_slug: 'secondhand', show_onsale_badge: true,
  show_filter_bar: true, sell_count: 1, want_count: 1, onsale_count: 2, sold_count: 1, total_count: 3 };

// routes: map of path-prefix -> data (or function(path, opts) -> data)
async function scenario(url, bodyHtml, routes) {
  const calls = [];
  const dom = new JSDOM(`<!doctype html><html><head></head><body>
    <script id="flarum-json-payload" type="application/json">{"session":{"csrfToken":"tok"}}</script>
    ${bodyHtml}
    </body></html>`, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.fetch = (path, opts) => {
    calls.push({ path: String(path), method: (opts && opts.method) || 'GET', body: opts && opts.body });
    let data = {};
    for (const prefix of Object.keys(routes)) {
      if (String(path).startsWith(prefix)) {
        data = typeof routes[prefix] === 'function' ? routes[prefix](String(path), opts) : routes[prefix];
        break;
      }
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ data }) });
  };
  dom.window.confirm = () => true;
  dom.window.alert = () => {};
  dom.window.eval(code.replace('module.exports = {};', ''));
  await sleep(150);
  return { dom, calls, doc: dom.window.document,
    card: () => (dom.window.document.getElementById('sh-root') || {}).innerHTML || '' };
}

const discussionBody = '<div class="DiscussionPage-stream"><div class="PostStream"><article>post</article></div></div>';
const listBody = `<div class="DiscussionList"><ul>
  <li class="DiscussionListItem" data-id="11"><a class="DiscussionListItem-title" href="/d/11">旧沙发</a></li>
  <li class="DiscussionListItem" data-id="12"><a class="DiscussionListItem-title" href="/d/12">旧桌子</a></li>
  <li class="DiscussionListItem" data-id="13"><a class="DiscussionListItem-title" href="/d/13">规则帖</a></li>
  </ul></div>`;
const listRoutes = {
  '/api/hooey/secondhand-config': CONFIG,
  '/api/hooey/secondhand-list': { enabled: true, show_onsale_badge: true,
    items: { '11': { board: 'secondhand', sold: false, status: 'sell', label: '出售' },
             '12': { board: 'secondhand', sold: true, status: 'sold', label: '已售' } } },
};

(async () => {
  // Guest on an on-sale secondhand discussion: badge, no button
  let s = await scenario('https://example.test/d/11-sofa', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/11': { enabled: true, discussion_id: 11, board: 'secondhand', is_secondhand: true,
      sold: false, sold_at: null, kind: null, status: 'sell', status_label: '出售',
      can_mark: false, logged_in: false },
  });
  check('guest sees 出售 card', s.card().includes('出售'));
  check('guest no toggle button', !s.card().includes('标记已售') && !s.card().includes('标记求购'));

  // Author on a sold discussion: 已售 + time + 改回出售, click toggles
  let toggled = null;
  s = await scenario('https://example.test/d/12-table', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/12/toggle': (path, opts) => {
      toggled = JSON.parse(opts.body);
      return { enabled: true, discussion_id: 12, board: 'secondhand', is_secondhand: true, sold: false,
        sold_at: null, kind: null, status: 'sell', status_label: '出售',
        can_mark: true, logged_in: true };
    },
    '/api/hooey/secondhand/12': { enabled: true, discussion_id: 12, board: 'secondhand', is_secondhand: true,
      sold: true, sold_at: '2026-12-27 21:40', kind: null, status: 'sold', status_label: '已售',
      can_mark: true, logged_in: true },
  });
  check('author sees 已售 + sold time', s.card().includes('已售') && s.card().includes('2026-12-27 21:40'));
  check('author sees 改回出售', s.card().includes('改回出售'));
  s.doc.getElementById('sh-toggle').click();
  await sleep(120);
  check('toggle POSTs sold:false', toggled && toggled.sold === false
    && s.calls.some(c => c.method === 'POST' && c.path === '/api/hooey/secondhand/12/toggle'));
  check('card flips back to 出售 + 标记已售/求购', s.card().includes('出售') && s.card().includes('标记已售') && s.card().includes('标记求购'));

  // Non-secondhand discussion (e.g. property-service / scenery): nothing
  s = await scenario('https://example.test/d/99-other', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/99': { enabled: true, discussion_id: 99, board: null, is_secondhand: false,
      sold: false, sold_at: null, kind: null, status: null, status_label: null,
      can_mark: false, logged_in: true },
  });
  check('non-secondhand renders nothing', s.card() === '');

  // List badges on the tag page + filter bar with counts
  s = await scenario('https://example.test/t/secondhand', listBody, listRoutes);
  const titles = [...s.doc.querySelectorAll('.DiscussionListItem-title')].map(el => el.innerHTML);
  check('sell list badge', titles[0].includes('出售'));
  check('sold list badge', titles[1].includes('已售'));
  check('excluded item no badge', !titles[2].includes('sh-list-badge'));
  const bar = s.doc.getElementById('sh-filter-bar');
  check('filter bar with counts', !!bar && bar.innerHTML.includes('全部（3）')
    && bar.innerHTML.includes('出售（1）') && bar.innerHTML.includes('求购（1）') && bar.innerHTML.includes('已售（1）'));
  check('全部 active by default', bar.querySelector('a.sh-active').textContent.startsWith('全部'));

  // ?secondhand=sold hides on-sale + excluded, keeps sold; fetch filter injected
  s = await scenario('https://example.test/t/secondhand?secondhand=sold', listBody, listRoutes);
  const items = [...s.doc.querySelectorAll('.DiscussionListItem')];
  check('sold filter hides onsale', items[0].style.display === 'none');
  check('sold filter keeps sold', items[1].style.display !== 'none');
  check('sold filter hides excluded', items[2].style.display === 'none');
  check('已售 active in bar', s.doc.querySelector('#sh-filter-bar a.sh-active').textContent.startsWith('已售'));
  await s.dom.window.fetch('/api/discussions?filter%5Btag%5D=secondhand&page%5Boffset%5D=20');
  const listCall = s.calls[s.calls.length - 1].path;
  check('load-more request gets server filter', decodeURIComponent(listCall).includes('filter[secondhand]=sold'));

  // Author marks a secondhand discussion as 求购
  let marked = null;
  s = await scenario('https://example.test/d/11-sofa', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/11/mark': (path, opts) => {
      marked = JSON.parse(opts.body);
      return { enabled: true, discussion_id: 11, board: 'secondhand', is_secondhand: true,
        sold: false, sold_at: null, kind: 'want', status: 'want', status_label: '求购',
        can_mark: true, logged_in: true };
    },
    '/api/hooey/secondhand/11': { enabled: true, discussion_id: 11, board: 'secondhand', is_secondhand: true,
      sold: false, sold_at: null, kind: null, status: 'sell', status_label: '出售',
      can_mark: true, logged_in: true },
  });
  check('author sees 标记求购', s.card().includes('标记求购'));
  s.doc.querySelector('.sh-mark[data-kind="want"]').click();
  await sleep(120);
  check('mark POSTs kind:want', marked && marked.kind === 'want');
  check('card flips to 求购 + 改回出售', s.card().includes('求购') && s.card().includes('改回出售'));

  // Property-service / scenery tag pages: no filter bar, no badges
  for (const slug of ['property-service', 'scenery']) {
    s = await scenario('https://example.test/t/' + slug, listBody, {
      '/api/hooey/secondhand-config': CONFIG,
      '/api/hooey/secondhand-list': { enabled: true, show_onsale_badge: true, items: {} },
    });
    check('no filter bar on ' + slug + ' page', !s.doc.getElementById('sh-filter-bar'));
    check('no badges on ' + slug + ' page', !s.doc.body.innerHTML.includes('sh-list-badge'));
  }

  // Legacy ?secondhand=lost is ignored: no server filter injected
  s = await scenario('https://example.test/t/property-service?secondhand=lost', listBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand-list': { enabled: true, show_onsale_badge: true, items: {} },
  });
  await s.dom.window.fetch('/api/discussions?filter%5Btag%5D=property-service&page%5Boffset%5D=20');
  const legacyCall = s.calls[s.calls.length - 1].path;
  check('legacy lost filter not injected', !decodeURIComponent(legacyCall).includes('filter[secondhand]'));
  check('legacy lost filter hides nothing',
    [...s.doc.querySelectorAll('.DiscussionListItem')].every(el => el.style.display !== 'none'));

  // Disabled: no card, no badges, no bar
  s = await scenario('https://example.test/t/secondhand', listBody, {
    '/api/hooey/secondhand-config': { enabled: false },
    '/api/hooey/secondhand-list': { enabled: false },
  });
  check('disabled no filter bar', !s.doc.getElementById('sh-filter-bar'));
  check('disabled no badges', !s.doc.body.innerHTML.includes('sh-list-badge'));

  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})();
