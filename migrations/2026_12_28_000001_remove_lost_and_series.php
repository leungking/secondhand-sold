<?php

use Illuminate\Database\Capsule\Manager as DB;
use Illuminate\Database\Schema\Blueprint;

/**
 * Lost-and-found marks and renovation series were removed entirely:
 * delete their mark rows (kind lost/found/claimed, or a series name
 * with no want kind), drop the series columns and their index, and
 * delete the four admin settings. Secondhand want marks stay.
 */
return [
    'up' => function () {
        $schema = DB::schema();
        $db = DB::connection();
        if ($schema->hasTable('hooey_discussion_marks')) {
            if ($schema->hasColumn('hooey_discussion_marks', 'series_name')) {
                // Rows that only carried a series go away; a want row
                // that also carried one keeps the want mark.
                $db->table('hooey_discussion_marks')
                    ->whereNotNull('series_name')
                    ->where(function ($query) {
                        $query->whereNull('kind')->orWhere('kind', '!=', 'want');
                    })
                    ->delete();
                $db->table('hooey_discussion_marks')
                    ->whereNotNull('series_name')
                    ->update(['series_name' => null, 'series_episode' => null]);
            }
            $db->table('hooey_discussion_marks')
                ->whereIn('kind', ['lost', 'found', 'claimed'])
                ->delete();
            $columns = array_values(array_filter(
                ['series_name', 'series_episode'],
                fn ($column) => $schema->hasColumn('hooey_discussion_marks', $column)
            ));
            if ($columns !== []) {
                $schema->table('hooey_discussion_marks', function (Blueprint $table) use ($columns) {
                    // The series index covers both columns; drop it first.
                    try {
                        $table->dropIndex('hooey_discussion_marks_series_index');
                    } catch (Throwable) {
                        // Index already gone; dropping the columns is enough.
                    }
                    $table->dropColumn($columns);
                });
            }
        }
        if ($schema->hasTable('settings')) {
            $db->table('settings')
                ->whereIn('key', [
                    'leungking-secondhand-sold.lost_enabled',
                    'leungking-secondhand-sold.lost_tag_slug',
                    'leungking-secondhand-sold.series_enabled',
                    'leungking-secondhand-sold.series_tag_slug',
                ])
                ->delete();
        }
    },
    'down' => function () {
        // The features are removed; nothing to restore.
    },
];
