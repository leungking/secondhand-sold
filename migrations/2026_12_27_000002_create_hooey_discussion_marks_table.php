<?php

use Flarum\Database\Migration;
use Illuminate\Database\Schema\Blueprint;

return Migration::createTable('hooey_discussion_marks', function (Blueprint $table) {
    $table->increments('id');
    $table->integer('discussion_id')->unsigned();
    // want (secondhand) | lost | found | claimed (lost-and-found)
    $table->string('kind', 20)->nullable();
    $table->string('series_name', 60)->nullable();
    $table->integer('series_episode')->unsigned()->nullable();
    $table->integer('marked_by')->unsigned()->nullable();
    $table->timestamps();
    $table->unique('discussion_id', 'hooey_discussion_marks_discussion_unique');
    $table->index(['series_name', 'series_episode'], 'hooey_discussion_marks_series_index');
    $table->foreign('discussion_id')->references('id')->on('discussions')->onDelete('cascade');
    $table->foreign('marked_by')->references('id')->on('users')->onDelete('set null');
});
