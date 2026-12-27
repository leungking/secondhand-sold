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
  show_filter_bar: true, sell_count: 1, want_count: 1, onsale_count: 2, sold_count: 1, total_count: 3,
  lost_enabled: true, lost_tag_slug: 'property-service', series_enabled: true, series_tag_slug: 'scenery',
  lost_count: 1, found_count: 1, claimed_count: 0, lost_total_count: 5 };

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
      can_mark: false, logged_in: false, series: null },
  });
  check('guest sees 出售 card', s.card().includes('出售'));
  check('guest no toggle button', !s.card().includes('标记已售') && !s.card().includes('标记求购'));

  // Author on a sold discussion: 已售 + time + 改回在售, click toggles
  let toggled = null;
  s = await scenario('https://example.test/d/12-table', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/12/toggle': (path, opts) => {
      toggled = JSON.parse(opts.body);
      return { enabled: true, discussion_id: 12, board: 'secondhand', is_secondhand: true, sold: false,
        sold_at: null, kind: null, status: 'sell', status_label: '出售',
        can_mark: true, logged_in: true, series: null };
    },
    '/api/hooey/secondhand/12': { enabled: true, discussion_id: 12, board: 'secondhand', is_secondhand: true,
      sold: true, sold_at: '2026-12-27 21:40', kind: null, status: 'sold', status_label: '已售',
      can_mark: true, logged_in: true, series: null },
  });
  check('author sees 已售 + sold time', s.card().includes('已售') && s.card().includes('2026-12-27 21:40'));
  check('author sees 改回出售', s.card().includes('改回出售'));
  s.doc.getElementById('sh-toggle').click();
  await sleep(120);
  check('toggle POSTs sold:false', toggled && toggled.sold === false
    && s.calls.some(c => c.method === 'POST' && c.path === '/api/hooey/secondhand/12/toggle'));
  check('card flips back to 出售 + 标记已售/求购', s.card().includes('出售') && s.card().includes('标记已售') && s.card().includes('标记求购'));

  // Non-secondhand discussion: nothing
  s = await scenario('https://example.test/d/99-other', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/99': { enabled: true, discussion_id: 99, board: null, is_secondhand: false,
      sold: false, sold_at: null, kind: null, status: null, status_label: null,
      can_mark: false, logged_in: true, series: null },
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
        can_mark: true, logged_in: true, series: null };
    },
    '/api/hooey/secondhand/11': { enabled: true, discussion_id: 11, board: 'secondhand', is_secondhand: true,
      sold: false, sold_at: null, kind: null, status: 'sell', status_label: '出售',
      can_mark: true, logged_in: true, series: null },
  });
  check('author sees 标记求购', s.card().includes('标记求购'));
  s.doc.querySelector('.sh-mark[data-kind="want"]').click();
  await sleep(120);
  check('mark POSTs kind:want', marked && marked.kind === 'want');
  check('card flips to 求购 + 改回出售', s.card().includes('求购') && s.card().includes('改回出售'));

  // Lost-and-found: guest sees badge only; author can mark claimed
  s = await scenario('https://example.test/d/21-keys', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/21': { enabled: true, discussion_id: 21, board: 'lost', is_secondhand: false,
      sold: false, sold_at: null, kind: 'lost', status: 'lost', status_label: '失物',
      can_mark: false, logged_in: false, series: null },
  });
  check('guest sees 失物 badge, no buttons', s.card().includes('失物') && !s.card().includes('sh-mark'));

  let lostMarked = null;
  s = await scenario('https://example.test/d/21-keys', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/21/mark': (path, opts) => {
      lostMarked = JSON.parse(opts.body);
      return { enabled: true, discussion_id: 21, board: 'lost', is_secondhand: false,
        sold: false, sold_at: null, kind: 'claimed', status: 'claimed', status_label: '已认领',
        can_mark: true, logged_in: true, series: null };
    },
    '/api/hooey/secondhand/21': { enabled: true, discussion_id: 21, board: 'lost', is_secondhand: false,
      sold: false, sold_at: null, kind: 'found', status: 'found', status_label: '招领',
      can_mark: true, logged_in: true, series: null },
  });
  check('author sees 招领 + 已认领 button', s.card().includes('招领') && s.card().includes('已认领'));
  s.doc.querySelector('.sh-mark[data-kind="claimed"]').click();
  await sleep(120);
  check('mark POSTs kind:claimed, card flips', lostMarked && lostMarked.kind === 'claimed'
    && s.card().includes('已认领'));

  // Unmarked property discussion: guest sees nothing, author sees mark buttons
  s = await scenario('https://example.test/d/22-notice', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/22': { enabled: true, discussion_id: 22, board: 'lost', is_secondhand: false,
      sold: false, sold_at: null, kind: null, status: null, status_label: null,
      can_mark: false, logged_in: false, series: null },
  });
  check('unmarked lost post: guest no card', s.card() === '');

  // Lost filter bar on the property-service page + list badges
  s = await scenario('https://example.test/t/property-service?secondhand=lost', listBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand-list': { enabled: true, show_onsale_badge: true,
      items: { '11': { board: 'lost', sold: false, status: 'lost', label: '失物' },
               '12': { board: 'lost', sold: false, status: 'found', label: '招领' } } },
  });
  const lostBar = s.doc.getElementById('sh-filter-bar');
  check('lost filter bar with counts', !!lostBar && lostBar.innerHTML.includes('全部（5）')
    && lostBar.innerHTML.includes('失物（1）') && lostBar.innerHTML.includes('招领（1）')
    && lostBar.innerHTML.includes('已认领（0）'));
  check('失物 active in lost bar', lostBar.querySelector('a.sh-active').textContent.startsWith('失物'));
  const lostItems = [...s.doc.querySelectorAll('.DiscussionListItem')];
  check('lost filter keeps lost, hides found+unmarked',
    lostItems[0].style.display !== 'none' && lostItems[1].style.display === 'none'
    && lostItems[2].style.display === 'none');
  check('lost list badges', lostItems[0].innerHTML.includes('失物') && lostItems[1].innerHTML.includes('招领'));

  // Series: directory + prev/next for guests, form for author
  const seriesPayload = { enabled: true, discussion_id: 32, board: 'series', is_secondhand: false,
    sold: false, sold_at: null, kind: null, status: null, status_label: null,
    can_mark: false, logged_in: false,
    series: { name: '我家装修记', episode: 2, prev_id: 31, next_id: 33, siblings: [
      { id: 31, title: '开工', slug: 'ep1', episode: 1, current: false },
      { id: 32, title: '水电', slug: 'ep2', episode: 2, current: true },
      { id: 33, title: '泥瓦', slug: 'ep3', episode: 3, current: false } ] } };
  s = await scenario('https://example.test/d/32-ep2', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/32': seriesPayload,
  });
  check('guest sees series name+episode', s.card().includes('我家装修记') && s.card().includes('第2期'));
  check('guest sees directory with current marked', s.card().includes('第1期 开工')
    && s.card().includes('第2期 水电（本期）') && s.card().includes('第3期 泥瓦'));
  check('guest sees prev/next links', s.card().includes('href="/d/31-ep1"') && s.card().includes('上一期')
    && s.card().includes('href="/d/33-ep3"') && s.card().includes('下一期'));
  check('guest no series form', !s.card().includes('sh-series-save'));

  let seriesSaved = null;
  s = await scenario('https://example.test/d/34-new', discussionBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand/34/series': (path, opts) => {
      seriesSaved = JSON.parse(opts.body);
      return { ...seriesPayload, discussion_id: 34, can_mark: true, logged_in: true,
        series: { name: '我家装修记', episode: 4, prev_id: 33, next_id: null, siblings: [
          { id: 33, title: '泥瓦', slug: 'ep3', episode: 3, current: false },
          { id: 34, title: '油漆', slug: 'ep4', episode: 4, current: true } ] } };
    },
    '/api/hooey/secondhand/34': { enabled: true, discussion_id: 34, board: 'series', is_secondhand: false,
      sold: false, sold_at: null, kind: null, status: null, status_label: null,
      can_mark: true, logged_in: true,
      series: { name: null, episode: null, siblings: [], prev_id: null, next_id: null } },
  });
  check('author sees series form', s.card().includes('sh-series-save') && s.card().includes('连载名'));
  s.doc.getElementById('sh-series-name').value = '我家装修记';
  s.doc.getElementById('sh-series-episode').value = '4';
  s.doc.getElementById('sh-series-save').click();
  await sleep(120);
  check('series POSTs name+episode', seriesSaved && seriesSaved.name === '我家装修记' && seriesSaved.episode === 4);
  check('after save directory shows', s.card().includes('第4期') && s.card().includes('取消连载'));

  // Series list badge
  s = await scenario('https://example.test/t/scenery', listBody, {
    '/api/hooey/secondhand-config': CONFIG,
    '/api/hooey/secondhand-list': { enabled: true, show_onsale_badge: true,
      items: { '11': { board: 'series', sold: false, status: 'series', label: '我家装修记 · 第2期' } } },
  });
  check('series list badge', s.doc.body.innerHTML.includes('我家装修记 · 第2期')
    && s.doc.body.innerHTML.includes('sh-list-badge-series'));
  check('no filter bar on scenery page', !s.doc.getElementById('sh-filter-bar'));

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
