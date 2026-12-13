# ReWatch: Watched 26 for LG webOS TV

**Download:** the installable IPK is attached to the [latest release](https://github.com/Kurrokin/ReWatch/releases/latest).

**Found a bug?** [Open a bug report](https://github.com/Kurrokin/ReWatch/issues/new?template=bug_report.yml). Please include your TV model, the app version and steps to reproduce.

Version **1.0.36** ports the supplied Android TV release **1.0.32**. The launcher title is **Watched 26** and the application ID is `cx.watched.webos`. Installing this ID leaves a separate installation of `com.aurora.watched` alone.

## Using the app

### Choose how Watched starts

On **Who’s watching?**, choose **Startup profile**. You can also find it in the profile menu or Settings while signed in.

- **Ask every time** keeps the profile picker on launch. This is the initial setting.
- **Use last profile** skips the picker and opens the profile you most recently used on this TV.
- **A named profile** opens that profile at startup even if you switched profiles during the previous session.

Choose **Switch profiles** at any time. The preference is local to the signed-in account on this TV. Watched checks the account’s current profiles before selecting one. Signing out resets the preference. If a saved profile disappears, the picker returns. Resuming a running app keeps the current session.

### Refresh content

Watched checks Home for fresh content on launch and whenever the app returns to the foreground. Choose **Refresh** in the top bar next to your profile at any time. It clears the browsing cache, requests current listings, and reloads the active content page. On a series page it checks the title, available seasons and the selected page of episodes. Opening a title or switching seasons also requests a fresh list. A video, open dialog or profile edit stays intact. When returning during playback, the underlying page updates after the player closes.

The refresh button shows **Refreshing…** while a request is running. For series, Watched checks the TV catalog and the app episode guide and reports the selected season's listing count. If the guide goes offline, a previously checked list stays visible. An episode marked **Web listing** appears in the guide ahead of the TV catalog. It may be upcoming or already playable. Select it to try playback. Automatic playback follows the TV release count.

Pressing Up from the first shelf restores the entire showcase on Anime, Shows, Movies and Home. The wheel scrolls up the page when it reaches the start of a shelf.

Browse Home, Shows, Movies and Anime without an account. Select the profile control at the top right for sign-in, profiles, Settings or remote help. Sign in by scanning the TV code or opening [watched.cx/link](https://watched.cx/link) on another device. Signed-in users can choose a profile, synchronize their list and progress, and open Live TV. Guest lists and progress are stored locally on the TV. Guest history stays separate from signed-in history.

| Remote input | Effect |
| --- | --- |
| Point and click | Highlight and activate any visible control. |
| Arrows and OK | Move focus, open a title or choose a control. During playback, OK reveals the controls. |
| Wheel | Scroll shelves or pages. In the player, seek in a film or episode, or change a live channel. |
| Green | Hide the playback controls without changing play or pause. Outside the player, open search. |
| Red, yellow, blue | Outside playback, open the account menu, My List and Settings, respectively. |
| Back | Dismiss a menu, hide playing controls, leave the player or go up a page. At Home, webOS handles exit. |
| Left and right | With the player bar hidden or the timeline focused, seek through video. Navigate live channels with the bar hidden. |
| Media buttons | Play, pause, stop and seek when the remote supplies these key events. |

The TV owns Home, volume, voice input and long Back. Search and profile names use the LG keyboard. The in-app W mark is removed. The TV launcher still uses the Watched icon.

**Audio** defaults to English when available. The source's normal track plays if English is absent. Choose a different default in Settings or change the current track in Audio. **Subtitles** start off and use the smallest size when enabled. Change size in Settings or at the end of the subtitle list. The TV controls some embedded caption styles. Burned-in text cannot be resized.

**Quality** groups entries by resolution by default. When a resolution repeats, select **Show all streams** at the bottom of the Quality menu to see the alternatives. Select **Group by resolution** to collapse them. You can also change **Settings → Quality list**. The TV remembers the preference. Expanding or collapsing the list keeps the current stream playing.

In the expanded list, each option has a stream number and, when available, an advertised bitrate and audio language. The bitrate comes from the source metadata and is not a measurement. Matching resolutions, bitrates and language labels do not guarantee identical video or audio. Select a different number to try that stream at the current position. Stream numbers apply to the current source and may change with a new playback session. Use **Source** to switch providers and **Audio** for other language tracks.

Automatic adapts to the connection. The native path uses the selected height as a ceiling for playlists with separate audio or subtitle groups. When multiple grouped renditions in one master share a height, the player uses the HLS engine to select the requested level. Streams without reliable resolution metadata remain individually accessible.

## Installing or rebuilding

The provided IPK contains the UI and its companion JavaScript service. There is no PC backend to keep running. The original APK is not required on the TV.

For another compatible TV, [set up LG Developer Mode and pair the CLI](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app). With the webOS CLI on the TV profile, replace `myTV` below with the paired device name. Developer Mode installations may be removed if the TV's developer session expires.

```text
ares-install -d myTV cx.watched.webos_1.0.36_all.ipk
ares-launch -d myTV cx.watched.webos
```

To rebuild, use Node.js 22 or 24 and npm in this source folder. The package lock pins dependencies. Use the CLI TV profile. The build bundles browser modules into a single local script and produces the installable IPK under `dist/`.

```text
npm ci
npx ares-config -p tv
npm test
npm run build
```

The browser entry is `app/main.js`. The TV launches `app/index.html` from the built package. Opening the source HTML directly in a desktop browser will not provide the LG service bridge. The app uses the native HTML media element, LG media options and a bundled HLS fallback. See [the API notes](API.md) for the interface recovered from the APK.

## Validation and limits

- Successfully packaged, installed and launched on an LG OLED65C4 running SDK 11.2.0. Checked real TV catalog rendering and service calls. A live API check on the TV returned an English track and three matching 1080p playlists for one sample. Media availability changes.
- Tested D-pad, pointer, wheel, Back, color and media inputs using simulated events. Browser tests covered playback with generated H.264/AAC and HLS fixtures, resume, seeking, captions, settings, menus, next episode and channel switching. Pairing, profile changes, token refresh and signed-in Live TV were tested with synthetic account responses. The included Node tests cover the protocol and playback regressions. Individual physical buttons, every provider and authenticated live playback were not independently verified.
- Built for the [webOS TV 26 browser engine](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine) and [JavaScript service runtime](https://webostv.developer.lge.com/develop/guides/js-service-basics). The UI scales from a 1920 × 1080 canvas. The TV's codec support and the source determine video resolution.
- Single-stream playback with channel switching. LG's [media FAQ](https://webostv.developer.lge.com/faq?ccm_paging_p=2&faqCategoryID=Technical+FAQ) does not support simultaneous video tags for the original app's two-stream Multi-View. Android-specific installation, updater, diagnostics and DNS options are not included. The app does not implement automatic intro skipping or subtitle timing offsets.
- The source package includes LG webOSTV.js 1.2.13, hls.js 1.7.5, Kazuhiko Arase's qrcode-generator 1.4.4, and Manrope fonts. See the licenses in `app/vendor`, `app/assets` and `NOTICES.md`. The application icons and fonts came from the supplied APK. No Watched account or media credentials are bundled. Sign out from the profile menu before transferring the TV.
