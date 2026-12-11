<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** BiepBop: the project of a release's video, its timed lyrics and its YouTube chapters. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('releases', function (Blueprint $table) {
            // biepbop.json inside storage/app/private/releases/{id}/, like the other files
            $table->string('biepbop_file')->nullable();
            // the lyrics as LRC, timed in BiepBop (Tap to sync)
            $table->text('lyrics_lrc')->nullable();
            // "0:00 Intro" lines from the markers in BiepBop, for the YouTube description
            $table->text('yt_chapters')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('releases', function (Blueprint $table) {
            $table->dropColumn(['biepbop_file', 'lyrics_lrc', 'yt_chapters']);
        });
    }
};
