<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\ApiError;
use App\Http\Controllers\Controller;
use App\Http\Resources\ReleaseResource;
use App\Models\Release;
use App\Models\Setting;
use App\Services\ReleaseFiles;
use App\Support\Input;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * BiepBop (biepbop.nl) makes the video of a release in the admin's browser. The Studio page opens
 * BiepBop in a window of its own and hands the release over with postMessage (public/js/biepbop.js);
 * BiepBop itself never talks to this server. Here: what that page sends to BiepBop, and the video,
 * project, chapters and timed lyrics it gets back.
 */
class BiepbopController extends Controller
{
    public function __construct(private readonly ReleaseFiles $files) {}

    /** What BiepBop needs to make the video: the release, and the look to start from. */
    public function show(string $id): JsonResponse
    {
        $release = Release::find(Input::id($id)) ?? throw ApiError::notFound('Release niet gevonden.');
        $settings = Setting::current();
        $own = $release->filePath('project') !== null;

        return response()->json([
            'biepbop_url' => $settings['biepbop_url'],
            'release' => [
                'id' => $release->id,
                'title' => $release->title,
                'artist' => $settings['artist_name'],
                'bpm' => $release->bpm,
                'lyrics' => $release->lyrics ?? '',
                'lrc' => $release->lyrics_lrc ?? '',
                'duration' => $release->duration,
            ],
            'audio_url' => $release->filePath('wav') ? "/media/{$release->id}/wav" : ($release->filePath('mp3') ? "/media/{$release->id}/mp3" : null),
            'cover_url' => $release->filePath('cover') ? "/media/{$release->id}/cover" : null,
            'project_url' => $own ? "/media/{$release->id}/project" : null,
            'template' => $own ? null : $this->template($release),
        ]);
    }

    /** The video from BiepBop, with its project, chapters and timed lyrics. */
    public function store(Request $request, string $id): JsonResponse
    {
        $release = Release::find(Input::id($id)) ?? throw ApiError::notFound('Release niet gevonden.');
        // only the two files BiepBop makes; the audio and the cover stay as they are
        $files = array_intersect_key($this->files->fromRequest($request), ['video' => true, 'project' => true]);
        if (empty($files['video'])) {
            throw ApiError::bad('De video van BiepBop ontbreekt (alleen MP4).');
        }
        $chapters = Input::text($request->input('chapters'), 5000, 'Hoofdstukken');
        $lrc = Input::text($request->input('lrc'), 200000, 'Getimede lyrics');
        DB::transaction(function () use ($release, $files, $chapters, $lrc) {
            $coverFromVideo = $release->cover_generated;
            foreach ($files as $kind => $f) {
                $release->{Release::FILE_COLUMNS[$kind]} = $this->files->store($release, $kind, $f);
            }
            // a cover that was a frame of the old video is made again from the new one
            if ($coverFromVideo) {
                $this->files->remove($release, 'cover');
                [$release->cover_file, $release->cover_generated] = [null, false];
            }
            $release->yt_chapters = $chapters;
            if ($lrc !== '') {
                $release->lyrics_lrc = $lrc;
            }
            $release->touch();
            $release->save();
        });
        $this->files->afterUpload($release);

        return response()->json(['release' => new ReleaseResource($release->fresh('folder'))]);
    }

    /**
     * The look of the newest BiepBop video in the same collection (else of any release), so the next
     * single of an album gets the album's look: BiepBop puts this release's title, cover and lyrics in it.
     */
    private function template(Release $release): ?array
    {
        $base = Release::query()->whereKeyNot($release->id)->whereNotNull('biepbop_file')->orderByDesc('updated_at')->orderByDesc('id');
        $candidates = $release->folder_id ? (clone $base)->where('folder_id', $release->folder_id)->limit(5)->get()->concat((clone $base)->limit(5)->get()) : $base->limit(5)->get();
        foreach ($candidates as $other) {
            if ($other->filePath('project')) {
                return ['release_id' => $other->id, 'title' => $other->title, 'project_url' => "/media/{$other->id}/project", 'same_collection' => $release->folder_id !== null && $other->folder_id === $release->folder_id];
            }
        }

        return null;
    }
}
