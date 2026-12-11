<?php

namespace Tests\Feature;

use App\Models\Folder;
use App\Models\Release;
use App\Models\Setting;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** The hand-over to BiepBop and the video, project, chapters and timed lyrics that come back. */
class BiepbopTest extends TestCase
{
    private const PROJECT = '{"app":"biepbop","version":4,"name":"x","layers":[{"id":"lyr1","type":"text","text":"Lanterns","studioRole":"title"}]}';

    private function inPieces(string $content, string $name = 'x'): string
    {
        $token = $this->app_()->postJson('/api/uploads', ['name' => $name, 'size' => strlen($content)])->assertCreated()->json('token');
        $this->app_()->call('POST', "/api/uploads/$token?offset=0", [], [], [], ['CONTENT_TYPE' => 'application/octet-stream', 'HTTP_X_REQUESTED_WITH' => 'dyc'], $content)->assertOk();

        return $token;
    }

    private function release(array $attrs = []): Release
    {
        $r = Release::create(['title' => 'Lanterns in the Rain', 'bpm' => 140, 'lyrics' => "[Chorus]\nLanterns in the rain", 'video_type' => 'Official Visualizer'] + $attrs);
        Storage::disk('local')->put("releases/{$r->id}/master.wav", self::wav());
        $r->forceFill(['wav_file' => 'master.wav'])->save();

        return $r;
    }

    public function test_the_hand_over_names_the_release_its_files_and_the_session_the_address(): void
    {
        $this->actingAs($this->admin());
        $r = $this->release();
        $this->getJson('/api/session')->assertJsonPath('biepbop_url', 'https://biepbop.nl/');
        $this->getJson("/api/releases/{$r->id}/biepbop")->assertOk()->assertJson([
            'biepbop_url' => 'https://biepbop.nl/',
            'release' => ['id' => $r->id, 'title' => 'Lanterns in the Rain', 'artist' => 'Distant Youth Co.', 'bpm' => 140, 'lrc' => ''],
            'audio_url' => "/media/{$r->id}/wav", 'cover_url' => null, 'project_url' => null, 'template' => null,
        ]);
    }

    public function test_listeners_get_no_address_no_hand_over_and_cannot_send_a_video(): void
    {
        $r = $this->release();
        $this->actingAs($this->listener());
        $this->getJson('/api/session')->assertJsonPath('biepbop_url', '');
        $this->getJson("/api/releases/{$r->id}/biepbop")->assertForbidden();
        $this->app_()->postJson("/api/releases/{$r->id}/biepbop", [])->assertForbidden();
        $this->get("/media/{$r->id}/project")->assertNotFound();
    }

    public function test_the_video_project_chapters_and_lyrics_come_back_and_the_next_single_gets_the_look(): void
    {
        $this->actingAs($this->admin());
        $album = Folder::create(['name' => 'Album']);
        $r = $this->release(['folder_id' => $album->id]);
        $next = $this->release(['title' => 'Paper Boats', 'folder_id' => $album->id]);

        // a project is not a video, and a video is needed
        $this->app_()->postJson("/api/releases/{$r->id}/biepbop", ['video_upload' => $this->inPieces(self::PROJECT)])->assertStatus(400);
        $this->app_()->postJson("/api/releases/{$r->id}/biepbop", ['project_upload' => $this->inPieces(self::PROJECT)])->assertStatus(400)->assertJson(['error' => 'De video van BiepBop ontbreekt (alleen MP4).']);
        // any JSON is not a BiepBop project
        $this->app_()->postJson("/api/releases/{$r->id}/biepbop", ['video_upload' => $this->inPieces(self::mp4()), 'project_upload' => $this->inPieces('{"layers":[]}            ', 'p.json')])->assertStatus(400)->assertJson(['error' => 'p.json is geen geldig BiepBop-project-bestand.']);

        $chapters = "0:00 Intro\n0:20 Drop\n1:05 Outro";
        $lrc = "[00:12.00]Lanterns in the rain\n";
        $out = $this->app_()->postJson("/api/releases/{$r->id}/biepbop", [
            'video_upload' => $this->inPieces(self::mp4()), 'project_upload' => $this->inPieces(self::PROJECT), 'chapters' => $chapters, 'lrc' => $lrc,
        ])->assertOk()->json('release');
        $this->assertTrue($out['has']['video']);
        $this->assertTrue($out['has']['project']);
        $this->assertSame($chapters, $out['yt_chapters']);
        $this->assertSame(trim($lrc), $out['lyrics_lrc']);
        $this->assertSame(self::mp4(), Storage::disk('local')->get("releases/{$r->id}/video.mp4"));
        $this->assertSame(self::PROJECT, $this->get("/media/{$r->id}/project")->assertOk()->streamedContent());

        // its own project comes back next time; the next single of the album gets its look
        $this->getJson("/api/releases/{$r->id}/biepbop")->assertJson(['project_url' => "/media/{$r->id}/project", 'template' => null, 'release' => ['lrc' => trim($lrc)]]);
        $this->getJson("/api/releases/{$next->id}/biepbop")->assertJson(['project_url' => null, 'template' => ['release_id' => $r->id, 'title' => 'Lanterns in the Rain', 'same_collection' => true]]);

        // a new video without timed lyrics keeps the ones it had; the chapters follow the new video
        $this->app_()->postJson("/api/releases/{$r->id}/biepbop", ['video_upload' => $this->inPieces(self::mp4(10))])->assertOk()
            ->assertJsonPath('release.lyrics_lrc', trim($lrc))->assertJsonPath('release.yt_chapters', '');
    }

    public function test_the_youtube_description_lists_the_chapters(): void
    {
        $this->actingAs($this->admin());
        $r = $this->release();
        $r->forceFill(['yt_chapters' => "0:00 Intro\n0:20 Drop\n1:05 Outro"])->save();
        $d = $this->app_()->postJson("/api/releases/{$r->id}/youtube", ['mode' => 'template'])->assertOk()->json('release.yt_description');
        $this->assertStringContainsString("⏱️ Chapters\n0:00 Intro\n0:20 Drop\n1:05 Outro", $d);
    }

    public function test_the_address_must_be_https_or_this_machine_and_may_be_a_folder_or_empty(): void
    {
        $this->actingAs($this->admin());
        foreach (['http://biepbop.nl' => 400, 'javascript:alert(1)' => 400, 'https://biepbop.nl/?x=1' => 400, 'https://user:pw@biepbop.nl' => 400] as $url => $code) {
            $this->app_()->putJson('/api/settings', ['biepbop_url' => $url])->assertStatus($code);
        }
        $this->app_()->putJson('/api/settings', ['biepbop_url' => 'https://Example.com/biepbop'])->assertOk();
        $this->assertSame('https://example.com/biepbop/', Setting::current()['biepbop_url']);
        $this->app_()->putJson('/api/settings', ['biepbop_url' => 'http://localhost:5173'])->assertOk();
        $this->assertSame('http://localhost:5173/', Setting::current()['biepbop_url']);
        $this->app_()->putJson('/api/settings', ['biepbop_url' => ''])->assertOk();
        $this->getJson('/api/session')->assertJsonPath('biepbop_url', '');
    }

    public function test_a_window_this_page_opens_keeps_its_line_back(): void
    {
        $res = $this->get('/')->assertHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
        $this->assertStringContainsString("frame-ancestors 'none'", (string) $res->headers->get('Content-Security-Policy'));
    }
}
