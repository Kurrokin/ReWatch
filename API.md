# Watched Android TV 1.0.32 API findings

The supplied APK has SHA-256 49096CB1F7C105200582675BE407B088CF18E21E7E88F309D7F65AB142EF2508. The classes.dex file contains compiled Android/Kotlin code, Retrofit method annotations and Kotlin serialization descriptors. The APK was inspected statically. No account credentials, account traffic or Android runtime were needed to derive the contract.

## Evidence

- The Retrofit base URL in the DEX is https://watched.cx/. The auth interface is Lz3/x and the data interface is LD3/l3. The port implements the contract independently. No Android bytecode or decompiler is needed at runtime.
- The application reads app-local credentials containing accessToken, refreshToken, expiresAt and user. Authenticated requests use a Bearer token. The APK's profile interceptor limits X-Watched-Profile to the matching origin and /api/tvapp/v1/ path. A 409 with code profile_gone invalidates the selected profile. The webOS client clears saved credentials on sign-out and refused refresh, shares a refresh between concurrent 401 responses, and keeps the profile attached to an in-flight write.
- DeviceCode contains code, pollToken and expiresIn in seconds. The sign-in QR encodes https://watched.cx/link?code= followed by the encoded user code. DevicePollRequest sends only pollToken. The APK polls every three seconds, observes Retry-After and treats expired or unknown as terminal. Approval must include a session.
- Saved title changes, live favorites and progress use a JSON envelope containing items and sentAt. Changes contain updatedAt. Both timestamps are Unix milliseconds. VOD positions and durations use seconds. Favorites use the channel linkKey. User profile changes send a color property that may be a color key or a picture key.
- Playback uses tmdbId, mediaType and optional season and episode. Advertised headers on play and access include X-Watched-Provider-Routes and X-Anime-Routes set to 1, with X-Media-Hosts and X-Box-Hosts set to *. The server returns server options, a stream, optional time-limited access routes, a target and a resume value. A placeholder stream is not a playable URL.
- Live playback acquires a lease with streamId and optional heldUrl. Live and VOD heartbeats use a matching local random deviceId and X-Device-Id, event (start, heartbeat or stop), seq starting at zero, a playback session ID, kind, mediaKey and title. The original schedules heartbeats at a random interval of 120 to 300 seconds.

## webOS application routes

| Method | Paths relative to /api/tvapp/v1/ |
| --- | --- |
| POST | device/code, device/poll, device/refresh, device/signout |
| GET | status, home, browse/{kind}, provider/{id}, art, because, cam, search, title/{type}/{id}, title/tv/{id}/season/{season} |
| GET and POST | profiles, library, live/favorites |
| PATCH and DELETE | profiles/{id} |
| GET | continue-watching, live, live/sources, live/panes, live/games, live/leagues, live/slate |
| POST | progress, progress/remove, play, server, access |

The client also has GET /api/live/schedule and POST /api/tv/live/playback, /api/live/heartbeat, /api/vod/subtitles and /api/jycdn/session. Both schedule and live/panes accept repeated ch parameters. Art and recommendation seed lists use comma-separated mediaType:id pairs. Search can send q, type, genre, year, sort, provider and seeds.

## Episode guide

For TV series the client also reads the APK's public GET `/api/app/title/{id}?type=tv&season={season}` route. The service permits only numeric show and positive season IDs and sends no profile or authorization headers. The guide returns a full season. The TV endpoint returns pages of 40 episodes. The app checks the show ID and season membership, merges by episode number, and prefers localized TV fields. The guide can return season one for an unknown season, so specials use only the TV endpoint.

## Limits and testing

The port does not implement the Android APK updater, crash reporting, install-key device management, alternate DNS path or vendor remote commands. The webOS client uses its own app-local storage and TV keyboard. No device identities, account tokens or live route tickets are embedded. Backend rules and media host behavior can change independently of this APK.

The tests in tests/contract.mjs exercised 30 synthetic requests, including token refresh coalescing, profile isolation, retry headers, guest requests, profile removal, progress and sign-out. A separate headless Chrome harness exercised the device-code view, QR rendering, three-second polling, profile selection and persistence, create/edit/delete confirmation and Back, sign-out and leaving during polling. Both tests used synthetic credentials and local mocked responses. Live account access and physical LG remote behavior require separate verification.

