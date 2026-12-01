# YouTube regression verification

Use this checklist after changing YouTube search, enqueueing, playback selection, iframe playback, room synchronization, or mobile playback UI. Run the automated checks first, then exercise the live YouTube flow from a domain-based origin. Record the test origin, selected verification path, browser, and results for each item.

## Environment constraints

YouTube may reject embedded playback when the page is opened from an IP address. `useYouTubeIframeEngine.ts` detects IPv4 and bracketed IPv6 origins and reports that the user should open the page through a domain name. On an IP origin, the iframe can remain blank and the "Tap to enable sound" recovery can appear unresponsive. Treat this as an origin limitation until reproduced on a domain.

Choose and record one verification path:

1. **Domain origin.** Map a local hostname to the test server in the hosts file and open the app with that hostname. This exercises the complete embed path.
2. **Dispatch-only.** Verify that a YouTube item selects `youtube-embed` or `video-embed`, and that the matching adapter mounts. Mark iframe playback and audible output as unverified.
3. **Non-YouTube audio source.** Use a supported non-YouTube source to check shared audio controls and room synchronization. This does not verify the YouTube iframe.

An IP-origin run cannot pass checks that require actual iframe playback. State which path was used so later runs can compare equivalent evidence.

## Automated baseline

Run from `linkle-web/`:

```powershell
pnpm typecheck
pnpm test:run src/components/YouTubePlayerAdapter.test.ts src/components/VideoEmbedPlayerAdapter.test.ts src/utils/audioEngine.test.ts
pnpm test:e2e
```

The focused unit tests cover engine dispatch, iframe lifecycle, volume, playback fallback, error reporting, autoplay recovery, and IP-origin messaging. They mock the YouTube IFrame API. A passing unit test does not prove that YouTube accepts the current origin or that a real browser produces audio.

The recorded E2E baseline has two known failures. The visual snapshot differs under Chromium 151 from the November 15 snapshot baseline. Its diff SHA256 was `27A6279F...` both at baseline commit `3db8c77e` and in the migrated worktree. The queue drag test `z-local-queue:131` failed 3/3 times on both baseline and current worktrees. These comparisons were made with separate worktrees and separate build output directories.

Repeated E2E runs can also trigger `POST /api/account/guest` rate limiting. The configured limit is `AUTH_MAX_ATTEMPTS=5` per 60 seconds. A 429 after repeated guest-login attempts is an environment limit. Stop retries, allow the window to expire, and report the response rather than attributing it to the YouTube change.

## Playback path

| # | Stage | Implementation | Expected result |
|---|---|---|---|
| 1 | Resolve a YouTube URL or ID | `backend-go/internal/platform/youtube/youtube.go` | A valid video resolves to the YouTube platform and carries its embed ID. Invalid or unsupported URLs follow the existing fallback/error path. |
| 2 | Select audio or video intent | `linkle-web/src/domains/playback/streamPreference.ts` and queue controls | Audio intent remains audio. Video intent is retained for YouTube and is not silently replaced by a ready audio cache. |
| 3 | Enqueue and persist the item | `linkle-web/src/domains/realtime/roomCommandStore.ts` and generated WebSocket contract | The room command includes the selected stream intent, and the acknowledged room item preserves it. |
| 4 | Resolve the server playback type | `backend-go/internal/realtime/runtime.go` and `backend-go/internal/platform/youtube/youtube.go` | Audio playback resolves to `youtube-embed`; video playback resolves to `video-embed`. |
| 5 | Publish authoritative room state | `backend-go/internal/realtime/` and `linkle-web/src/transport/realtimeDecoder.ts` | The client accepts the server playback type and current queue/play epoch. |
| 6 | Select a frontend engine | `linkle-web/src/utils/audioEngine.ts` and `linkle-web/src/components/AudioEngine.vue` | `youtube-embed` mounts `YouTubePlayerAdapter`; `video-embed` mounts `VideoEmbedPlayerAdapter`; other sources keep their own engine. |
| 7 | Create and configure the iframe | `linkle-web/src/composables/useYouTubeIframeEngine.ts` | The IFrame API loads once, passes the current origin, and sets volume before starting the current video. |
| 8 | Synchronize playback with the room | `linkle-web/src/composables/useYouTubeIframeEngine.ts` and `linkle-web/src/composables/useAudioPlayerAdapter.ts` | Play, pause, seek, buffering, started, stalled, and ended state follow the active queue item and playback epoch. |
| 9 | Recover from autoplay restrictions | `linkle-web/src/components/YouTubePlayerAdapter.vue` and `linkle-web/src/components/VideoEmbedPlayerAdapter.vue` | A user gesture retries playback when the browser requires one. Successful playback clears the prompt and error state. |
| 10 | Handle embed failures and cleanup | `linkle-web/src/composables/useYouTubeIframeEngine.ts` | The user receives a useful error, the room gets one playback error for the active item, timers stop, and unmount destroys the iframe. |

## Regression checks

### Main flow

| # | Check | Expected result |
|---|---|---|
| 1 | Search for a known playable YouTube video. | The result shows the expected title, channel, duration, and artwork. |
| 2 | Enqueue a YouTube video with audio intent. | The room queue contains one item with audio intent. |
| 3 | Enqueue a YouTube video with video intent. | The room queue contains one item with video intent. |
| 4 | Start an audio-intent YouTube item with a usable stream. | The audio path starts. The hidden iframe adapter is not mounted. |
| 5 | Start a video-intent YouTube item. | The visible video adapter mounts and the YouTube image appears on a domain origin. |
| 6 | Restart or reconnect the room while a video-intent item is current. | The item remains on `video-embed`; a ready audio cache does not change the intent. |
| 7 | Switch between YouTube video and another queued item. | The iframe follows the new queue ID and playback epoch without retaining the previous item. |
| 8 | Complete or skip the current YouTube item. | The room advances once and the old iframe no longer reports playback events. |

### Audio and room-state regressions

| # | Check | Expected result |
|---|---|---|
| 9 | Change master volume before the iframe becomes ready. | The configured YouTube volume is applied before the video begins. |
| 10 | Change master volume, YouTube volume offset, and mute state during playback. | IFrame volume follows the effective value and reaches zero while muted. |
| 11 | Pause and resume from the room controls. | The iframe pauses and resumes with the room state. |
| 12 | Seek from the room controls. | The iframe seeks to the requested room position. |
| 13 | Let playback continue through a synchronization interval. | The reported position follows the iframe's current time without restarting the video. |
| 14 | Trigger the native YouTube audio stream fallback. | The same item moves to the iframe at the current room position without sending a duplicate playback error or changing its epoch. |

### Mobile

| # | Check | Expected result |
|---|---|---|
| 15 | Open the video-intent item on a supported mobile viewport. | The video iframe fits the player area and does not cover room controls. |
| 16 | Tap the playback recovery control when it is shown. | The gesture retries playback and the prompt disappears after playback starts. |
| 17 | Rotate or resize the viewport while video is playing. | The video remains visible, keeps its aspect ratio, and the room controls remain reachable. |
| 18 | Navigate away from the mobile player or switch queue items. | The previous iframe is removed and no stale audio or event updates continue. |

### Error paths

| # | Check | Expected result |
|---|---|---|
| 19 | Open the app through an IP address and load a video with embedding disabled. | The error explains that YouTube rejected the IP origin and recommends a domain. Record this as an origin-limited run. |
| 20 | Use an invalid, deleted, private, or embedding-disabled video. | The error explains the likely cause, reports one room playback error, and does not leave buffering active. |
| 21 | Block or delay the IFrame API request. | The engine reports an API loading failure, clears buffering, and does not create repeated toasts. |
| 22 | Trigger buffering followed by a terminal error, then emit another buffering event. | The terminal error remains visible, a second room error is not sent, and the buffering timer is cleared. |

## Report format

Record:

- Commit under test and whether the worktree is isolated.
- Origin used, such as a configured domain or an IP address.
- Verification path selected above.
- Browser and viewport, including mobile emulation details.
- Results for checks 1–22, with failures and skipped checks identified by number.
- Whether failures match the recorded Playwright baseline or involve guest-login rate limiting.

## Local verification record

Run date: 2026-11-30

- Commit under test: `bca5875d`, local worktree.
- Path: A, real YouTube Data API key and a domain origin.
- Origin: `http://linkle.local:5174`, mapped to loopback. Vite allowed the host and the backend accepted the origin.
- Browser: Chromium 152. Desktop viewport was 1402x876. A separate Playwright Chromium run used 430x932.
- Search found Rick Astley’s official video, with the expected YouTube ID `dQw4w9WgXcQ`.
- Video intent produced `playerType: "video-embed"`, mounted `#yt-video-player-container`, and loaded a YouTube iframe whose `origin` was `http://linkle.local:5174`.
- Audio intent stayed in the queue as `preferredStream: "audio"` and `playerType: "youtube-embed"`.
- Pause, resume, seek, volume, mute, playback position updates, and a second guest client's room-state synchronization were exercised.
- Checks 1-13 passed except check 14, which was not isolated as a native-stream fallback.
- Check 15 was covered for the mobile shell and bottom navigation. A mobile video iframe run was not completed.
- Checks 16, 18, and 20-22 were not forced through destructive or synthetic browser faults in this run. The focused adapter tests cover the corresponding recovery and error handling paths.
- Check 17 was not completed because the preview viewport resize API failed to redraw the active desktop tab. The normal 430x932 mobile shell remained usable.
- Check 19 was not run as a failure case. The successful run used the required domain origin.
- No new Playwright baseline comparison was run. The known visual and queue-drag failures remain documented in the automated baseline section.

### Follow-up closeout run

Run date: 2026-11-30

- Services: backend readiness `http://127.0.0.1:18082/actuator/health/readiness` was `UP`; Vite was restarted on `http://linkle.local:5174` with `VITE_BACKEND_URL` and `VITE_API_URL` pointing at port 18082. The API key remained process-only and was not written to the repository.
- Browser: Playwright Chromium 151, independent mobile context with `430x932`, `isMobile: true`, and touch enabled. The origin was `http://linkle.local:5174`.
- Check 15 passed. Video intent mounted the fixed `#yt-video-player-container` at `320x180`, and real YouTube playback/stat requests used the configured domain origin.
- Check 16 was not needed in this run. Autoplay succeeded and the `Tap to enable sound` recovery control did not appear.
- Check 17 passed. After resizing to `932x430`, the video panel remained visible and the Now, Queue, and Search navigation controls stayed within the viewport.
- Check 18 passed for cleanup. Navigating to Queue removed the YouTube iframe and no stale iframe remained. The empty host wrapper remained in the layout, which is expected for the mounted audio engine shell.
- Check 14 remains unverified. The video-intent run made no `/api/youtube/stream/` request, so the native-stream cache precondition was not met and there was no valid failure to inject.
- Checks 20 and 21 remain unverified in the browser. An API-abort route was exercised on a fresh page without an active player, so it did not constitute a valid player error-path run. The focused adapter and iframe-engine tests remain the authoritative coverage for these branches.
