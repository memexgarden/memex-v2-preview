# Transcription Server Test Scenarios

## Public API guardrails

1. `GET /ping` returns `200 { ok: true }`.
2. `POST /transcribe` without bearer auth returns `401`.
3. `POST /transcribe` with malformed payload (missing `url`) returns `400`.

## Normal production flow

4. `POST /transcribe` with valid auth and valid URL calls the direct in-process transcription handler and returns `200` with transcript payload.
5. A final refusal by Groq keeps its status. The body names the status and the request ID, not the text of Groq, and the headers keep the upstream correlation headers (`x-upstream-request-id`, `x-upstream-region`, `x-upstream-cf-ray`).

## Fixture test mode flow

6. Test mode is rejected with `403` when `MEDIA_TRANSCRIPTION_ENABLE_TEST_MODE` is not enabled.
7. Test mode resolves fixture + loads static synthetic HLS playlists that reference shared `sound/silence` primitives + probes fixture audio + replays captured per-chunk provider responses through the real in-process chunk/remux/merge pipeline.
8. Test mode returns `404` when no fixture matches request URL / fixture id.
9. Real fixture probe test against shortest captured Twitter HLS fixture validates local fixture wiring (skips when `ffmpeg` is unavailable).
10. Fixture matrix coverage includes all requested real URLs with synthetic fixture metadata + chunk-response fixtures (fixture replay depends on chunk responses, not pre-merged transcript payloads):
    - `twitter-2037746665428516864` (~8.9m; deterministic target chunk size `10m`)
    - `twitter-2037163584556601344` (~39m; deterministic target chunk size `15m`)
    - `twitter-2038398539517038592` (~84m; deterministic target chunk size `15m`)
    - `twitter-1998043365942947841` (~150m; deterministic target chunk size `15m`)
    - `twitter-2002993549122703360` (~234m; deterministic target chunk size `15m`)
11. Fixture-mode API replay test runs the shortest real fixture end-to-end and verifies non-empty transcript text/segments with the matching `x-transcription-test-fixture-id`.
12. Static synthetic playlist test verifies fixture playlists only reference shared primitive files (`init.mp4`, `sound.m4s`, `silence.m4s`) rather than per-segment assets.
13. Guardrail test asserts fixture file count stays below a strict cap to prevent regression to large fixture footprints.
