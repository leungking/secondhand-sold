<?php

use Flarum\Database\Migration;
use Illuminate\Database\Schema\Blueprint;

return Migration::createTable('hooey_secondhand_sold', function (Blueprint $table) {
    $table->increments('id');
    $table->integer('discussion_id')->unsigned();
    $table->integer('sold_by')->unsigned()->nullable();
    $table->dateTime('sold_at');
    $table->timestamps();
    $table->unique('discussion_id', 'hooey_secondhand_sold_discussion_unique');
    $table->foreign('discussion_id')->references('id')->on('discussions')->onDelete('cascade');
    $table->foreign('sold_by')->references('id')->on('users')->onDelete('set null');
});
