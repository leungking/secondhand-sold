# secondhand-sold

Flarum extension: discussion marks and series （帖子标记与连载）.
One extension covers three boards, each configured by tag slug and
each with its own admin switch.

## 二手：出售 / 求购 / 已售

- Discussions in the configured secondhand tag (default slug
  `secondhand`) are 出售 (sell) by default. The author or an admin
  can mark one 求购 (want) or 已售 (sold) from the discussion page
  and change it back at any time. Nobody else can. Sold wins over
  want; marking back to sell deletes the sold record.
- List titles carry a badge: green 出售 / blue 求购 / grey 已售
  (the sell badge can be turned off in admin).
- The secondhand tag page shows a filter bar: 全部 / 出售 / 求购 /
  已售 with counts.

## 失物认领：失物 / 招领 / 已认领

- Discussions in the configured lost-and-found tag (default slug
  `property-service`) show no badge until the author or an admin
  marks 失物 (lost) / 招领 (found) / 已认领 (claimed); the mark can
  be cleared again.
- List titles carry the badge, and the tag page shows a filter
  bar: 全部 / 失物 / 招领 / 已认领 with counts.

## 装修连载

- Discussions in the configured series tag (default slug
  `scenery`) can be given a series name + episode （连载名 + 期数）
  by the author or an admin.
- The discussion shows the series directory (same author, same
  series name, ordered by episode) with the current episode
  marked and prev/next links. List titles carry a
  `连载名 · 第N期` badge.

Filtering is server-side (`filter[secondhand]=sell|want|sold|
onsale|lost|found|claimed` on the discussions API), so pagination
and load-more stay correct. Sticky discussions (e.g. a board rules
post) are excluded by default: no badge, no card, not counted, in
no filter. Deleting a discussion removes its marks.

## 后台配置

后台 → 扩展 → 帖子标记与连载：总开关、二手板块 slug、列表是否显示
出售徽章、板块页是否显示筛选栏、置顶帖是否不参与、是否开启失物认领
标记、失物板块 slug、是否开启装修连载、连载板块 slug。
