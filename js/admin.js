(function () {
  var app = flarum.reg.get('core', 'admin/app');
  app.initializers.add('leungking-secondhand-sold-admin', function () {
    var S = function (key, type, label, help) {
      return { setting: 'leungking-secondhand-sold.' + key, type: type, label: label, help: help };
    };
    app.registry.for('leungking-secondhand-sold')
      .registerSetting(S('enabled', 'bool', '开启二手标记', '关闭后出售/求购/已售徽章、筛选栏与标记按钮都不再显示，记录保留。'))
      .registerSetting(S('tag_slug', 'text', '二手板块 slug', '该板块的帖子显示出售/求购/已售。默认 secondhand。'))
      .registerSetting(S('show_onsale_badge', 'bool', '列表显示出售徽章', '关闭后列表标题只显示求购/已售徽章，出售帖子不加徽章。帖子页始终显示状态。'))
      .registerSetting(S('show_filter_bar', 'bool', '板块页显示筛选栏', '在二手板块页显示全部/出售/求购/已售筛选（含数量）。'))
      .registerSetting(S('exclude_sticky', 'bool', '置顶帖不参与', '开启后置顶帖（如发帖规则）不显示徽章、不计数、不进筛选。'));
  });
})();
module.exports = {};
