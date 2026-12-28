# secondhand-sold

Flarum extension: secondhand discussion marks （二手标记）.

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

Filtering is server-side (`filter[secondhand]=sell|want|sold|
onsale` on the discussions API), so pagination and load-more stay
correct. Sticky discussions (e.g. a board rules post) are excluded
by default: no badge, no card, not counted, in no filter. Deleting
a discussion removes its marks.

## 后台配置

后台 → 扩展 → 二手标记：总开关、二手板块 slug、列表是否显示
出售徽章、板块页是否显示筛选栏、置顶帖是否不参与。
