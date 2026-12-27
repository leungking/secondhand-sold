# secondhand-sold

Flarum extension: secondhand sold marker （二手已售）.

- Discussions in the configured secondhand tag (default slug
  `secondhand`) are 在售 (on sale) by default. The discussion author
  or an admin can mark one 已售 (sold) from the discussion page and
  change it back to 在售 at any time. Nobody else can.
- List titles carry a badge: green 在售 / grey 已售 (the on-sale
  badge can be turned off in admin, leaving only 已售).
- The secondhand tag page shows a filter bar: 全部 / 在售 / 已售
  with counts. Filtering is server-side
  (`filter[secondhand]=sold|onsale` on the discussions API), so
  pagination and load-more stay correct.
- Sticky discussions (e.g. a board rules post) are excluded by
  default: no badge, no card, not counted, in neither filter.
- Deleting a discussion removes its sold record.

## 后台配置

后台 → 扩展 → 二手已售：总开关、二手板块 slug、列表是否显示在售徽章、
板块页是否显示筛选栏、置顶帖是否不参与。
