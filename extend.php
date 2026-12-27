<?php

use Flarum\Discussion\Search\DiscussionSearcher;
use Flarum\Extend;
use Flarum\Search\Database\DatabaseSearchDriver;
use Hooey\SecondhandSold\Controller\SecondhandController;
use Hooey\SecondhandSold\Search\SecondhandFilter;

return [
    (new Extend\Frontend('forum'))
        ->js(__DIR__.'/js/forum.js'),

    (new Extend\Frontend('admin'))
        ->js(__DIR__.'/js/admin.js'),

    (new Extend\Locales(__DIR__.'/locale')),

    (new Extend\Settings())
        ->default('leungking-secondhand-sold.enabled', '1')
        ->default('leungking-secondhand-sold.tag_slug', 'secondhand')
        ->default('leungking-secondhand-sold.show_onsale_badge', '1')
        ->default('leungking-secondhand-sold.show_filter_bar', '1')
        ->default('leungking-secondhand-sold.exclude_sticky', '1')
        ->default('leungking-secondhand-sold.lost_enabled', '1')
        ->default('leungking-secondhand-sold.lost_tag_slug', 'property-service')
        ->default('leungking-secondhand-sold.series_enabled', '1')
        ->default('leungking-secondhand-sold.series_tag_slug', 'scenery'),

    (new Extend\Routes('api'))
        ->get('/hooey/secondhand-config', 'hooey.secondhand.config', SecondhandController::class)
        ->get('/hooey/secondhand-list', 'hooey.secondhand.list', SecondhandController::class)
        ->get('/hooey/secondhand/{id}', 'hooey.secondhand.show', SecondhandController::class)
        ->post('/hooey/secondhand/{id}/toggle', 'hooey.secondhand.toggle', SecondhandController::class)
        ->post('/hooey/secondhand/{id}/mark', 'hooey.secondhand.mark', SecondhandController::class)
        ->post('/hooey/secondhand/{id}/series', 'hooey.secondhand.series', SecondhandController::class),

    // Server-side list filter (pagination-correct):
    // filter[secondhand]=sell|want|sold|onsale on the secondhand tag,
    // filter[secondhand]=lost|found|claimed on the lost-and-found tag.
    (new Extend\SearchDriver(DatabaseSearchDriver::class))
        ->addFilter(DiscussionSearcher::class, SecondhandFilter::class),
];
