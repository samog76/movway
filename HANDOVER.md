# Movway — handover

Everything a fresh session needs to pick this up: what the app is, what was built,
what was proven impossible and why, and the one task waiting at the front of the queue.

**State:** v2.0.3 · versionCode 25 · 233 web tests and 19 Android tests passing

---

## 1. What Movway is

A React app (Vite + TypeScript + Tailwind) that browses movies and TV using TMDB for
metadata and plays them from third-party sources. It ships two ways: a web build, and a
**Capacitor-packaged Android APK aimed at Google TV**, sideloaded to a television and
driven with a remote.

The TV build is the one that matters. Almost every hard problem in this project comes from
that context: a D-pad instead of a pointer, a WebView instead of a browser, and a ten-foot
interface instead of a desktop one.

The interface follows cinejoy.pk's layout, at the owner's request: a deep green-black ground
(`#04120B`), a full-bleed rotating hero that shows each title's own logo art, a frosted-glass
pill navigation, white pill actions, rounded poster rows and Inter throughout, with yellow
kept for ratings. Only the look is borrowed. The wordmark, copy and artwork are Movway's or
come from TMDB. Tokens live in `src/index.css`; the `.glass`, `.btn-play` and `.btn-glass`
classes there are the building blocks.

---

## 2. Feature state at a glance

| Area | State | Notes |
|---|---|---|
| Browsing & search | **works** | Home, Browse, Search, watch page with episode picker and cast. Search keeps its query in the URL so Back returns to results. |
| D-pad navigation | **works** | Pinned highlight, rows that remember their card, glide scrolling measured from YouTube for TV. See §6. |
| Back button | **works** | Steps back through the app; exits only from the first screen. |
| TV app player | **works** | Android TV's own player surface (Leanback + MediaSession) over every source. See §3b. |
| Web native player | **needs a backend** | Movway's own `<video>` + hls.js with working controls. Active only when a streaming backend is configured. |
| Embedded player | **default unproven** | vidsrc.mov leads by the owner's choice but was never seen to play from the development network — see §6c. VixSrc, VidLink and VidCore follow; VixSrc is the one measured to work (§3). |
| Streaming backend | **next up** | Needs a CinePro Core instance on an **https** address. The one outstanding task. |

---

## 3. How playback is controlled on the website

The TV app no longer plays this way; see §3b.

VixSrc sits behind vidsrc.mov (§6c), with VidLink and VidCore after it. What VixSrc supports was **measured against the live player**, not
taken from its docs — and the docs were wrong in one place that mattered.

| Capability | Result |
|---|---|
| `startAt` seeking | **works** — a load with `startAt=120` landed at 125.9s |
| `PLAYER_EVENT` telemetry | **works** — real currentTime and duration arrive |
| Space toggles play/pause in their player | **works** |
| Arrow keys seek in their player | **no** — 0 delta across two presses while paused |
| Keys sent to the frame Movway embeds | **do not reach the player** — the handler lives in a frame nested inside it |

This last row was re-tested with a **real** key press rather than a synthetic DOM
dispatch (the browser's own input pipeline, with focus genuinely on the iframe). Playback
did not pause and the position kept advancing 13→14→15→16→17. Handing the remote to the
embed therefore cannot work, and pausing must unload the frame.

**The docs describe the telemetry payload under `data`. It actually arrives under `event`:**

```
{ type: "PLAYER_EVENT", event: { event: "timeupdate", currentTime: 40, duration: 8175.7 } }
```

Parsing the documented shape silently produced a dead scrub bar. `parseTelemetry` in
`src/lib/embedBridge.ts` accepts both.

Because keys cannot reach their player, Movway does not hand the remote over. It draws its
own controls and drives the embed through the two channels that do work:

- **Position and duration** come from their telemetry, so the clock and scrub bar show real
  numbers. A `~` prefix marks the brief window before the player reports in.
- **Seeking** reloads the frame at a new `startAt`.
- **Play/pause** tears the frame down — the only thing that reliably stops a player that
  ignores commands — and puts it back at the captured offset.

Verified end to end against the live embed: pause removed the frame, resume returned it at
`startAt=8`, forward-a-minute moved `startAt` 8 → 91, and the scrub bar carried the real
duration of 8176s.

Resuming reloads the provider's page — unavoidable, since unloading is the only thing that
stops it. What is avoidable is *looking* like a restart, so the known duration and position
survive a same-title reload (the scrub bar keeps its range rather than collapsing to empty)
and a "Resuming at 00:20" notice covers the wait. That notice ends when the player reports
in, capped at six seconds so a silent provider never leaves it sitting over playing film.

Their own chrome stays visible underneath, because a cross-origin frame's UI cannot be
removed. Nothing on screen depends on it.

### The other path: a streaming backend

`src/lib/omss.ts` and `src/components/NativePlayer.tsx` still exist and are dormant. If a
CinePro Core address is set in Settings, Movway plays the stream in its own `<video>` with
hls.js instead of embedding anything, which is strictly better — every control is a plain
operation on an element the app owns. See §4.

## 3b. How the TV app plays (2026-12-26)

Play on a TV opens `PlayerActivity`, not a page in the app's WebView. The viewer
gets Android TV's own controls, full screen, and the system knows what is on:
the remote's media keys, the home screen's "now playing" and voice commands all
work through a `MediaSession`.

- **The source is still the source's page**, framed as the website frames it, in
  a second WebView (`WebStage`). Movway does not extract, proxy or re-serve
  anyone's stream. `res/raw/player_bridge.js` works every frame: it finds the
  page's own `<video>`, makes it fill the screen, reports its position and
  subtitles, and does what the remote asks: play, pause, seek, tracks.
- **There are three ways into the frames** (`FrameLink.Way`), and which one is
  used depends on the TV's WebView. Settings shows its version.
  1. *Every frame.* The WebView puts the bridge in each frame itself. This is
     the one that works whatever a source does. androidx only sees it from
     WebView 101, where the feature is called `DOCUMENT_START_SCRIPT:1`. WebView
     91 to 100 have it as `DOCUMENT_START_SCRIPT`, and 85 to 90 with `:dev` on
     the end, so `FrameLink` reads the WebView's own list and calls it directly.
     2.0.1 did not. On the owner's TV VidSrc then had controls and VidZee and
     VidCore had none. On WebView 91 VidCore's half of that was reproduced;
     VidZee's (its move to `vaplayer.ru`, below) and the TV's own WebView
     version are inferred.
  2. *Local page.* The bridge runs in Movway's own page, at an address inside
     the app, which a WebView setting lets into anything it frames
     (`player_finder.js`). VidZee refuses to be framed by it: its rule is
     `frame-ancestors *`, and `*` does not cover `file:`.
  3. *Same address.* Movway's page is given the source's own address. It cannot
     follow VidZee to `vaplayer.ru`, its fallback, and VidCore shuts it out by
     setting `document.domain`.

  `WebStage` moves on to the next way when a page has loaded and the bridge has
  not been heard from it for 3 s. WebView 101 and later only ever use the first.
- **Do not fetch the source's pages in the app to write a script in.** It was
  tried: VidSrc answers with a Cloudflare check, and a script tag left in the
  page breaks VidZee's React.
- **An advert's window is given nowhere to go, not refused.** Told that it was
  refused, VidSrc's advert takes every following press of OK too, and the play
  button never gets one.
- **OK goes by what the film is meant to be doing**, not by whether it is moving:
  one waiting for data is not moving, and OK then did nothing.
- `PagePlayer` presents that `<video>` as a Media3 `Player`, so Leanback's
  controls and the `MediaSession` treat it like any other film. With a streaming
  backend set (§4), `DirectPlayer` plays the stream in ExoPlayer instead.
- `src/lib/tvPlayer.ts` sends the queue (a film, or the season from the chosen
  episode) and receives progress, which feeds Continue Watching.
- **A source that shows nothing for 40 s** hands over to the next one, unless the
  viewer picked it; then it says so and offers the list. VidSrc needs a press on
  its own play button, so a pointer appears for it. "The source's page" in the
  controls brings the pointer up on any source.
- **Messages from a closed page arrive late.** `WebStage` checks which WebView
  each one came from. Without that the next episode started where the last one
  was, or was marked as finished before it began.
- **Questions keep the remote to their own buttons** (`onQuestionKey`). The film's
  controls are still there underneath, invisible, and Android's focus search
  finds them.
- **The page's process can be killed** when a TV runs short of memory. The film
  reopens where it was; `MainActivity` does the same for the app's own page.
- **`MainActivity` finishes itself when it is not the first screen.** A TV's home
  screen, an installer's "Open" button and a file manager start the app with
  different intents, and Android answers with a second copy over a paused film.

Seen playing on emulators with a real WebView 91 (Android 12, *every frame* under
its earlier name) and a real WebView 83 (Android 11, *local page* and *same
address*): test pages that cut themselves off with `document.domain`, swap to
another site's player halfway, or refuse a local page. On 91 also VidZee and
VidCore, with every key. An earlier build covered autoplay, a page that needs a
click, a source that has moved, a page that never starts, subtitles, next
episode, media keys, Home and back. VidSrc opens and is reached, but its picture
was not seen: the emulator's processor gets one byte of the sound's header wrong
(`ff` for `10`), which a real Chromium 90 does not. VidSrc's controls do work on
the owner's TV. Not seen: 2.0.2 or 2.0.3 on any real television.

## 4. The one task outstanding

Stand up a **CinePro Core** instance ([docs.cinepro.cc](https://docs.cinepro.cc)) and put
its address into Movway's Settings. Everything on the app side is finished and waiting.

> ### Read before deploying
>
> In a previous session the Render and Supabase connectors were authenticated as a
> **different person's accounts** (`ogheneovosegba360@gmail.com` / "thatcrazydave's Org"),
> not the repo owner's. A `cinepro-core` service was created there by mistake and needs
> deleting by that account holder — the Render MCP has no delete tool, and the owner sees
> "Access denied".
>
> **Confirm which account a connector is signed in to before creating, deploying, or
> spending anything.**

### Steps

1. **Confirm the Render account is yours.** List workspaces and check the email against
   your own before doing anything else. If it isn't yours, stop and reconnect Render in
   your Claude connector settings.

2. **Deploy CinePro Core.** Render only deploys repos connected to your GitHub, so use the
   existing fork at `github.com/samog76/core`. It is a Node service, not Docker.

   ```
   # Build and start commands
   npm install && npm run build
   npm run start

   # Environment
   NODE_ENV=production
   HOST=0.0.0.0
   CORS_ORIGIN=*
   CACHE_TYPE=memory
   PUBLIC_URL=https://<your-service>.onrender.com
   NPM_CONFIG_INCLUDE=dev   # see step 3
   TMDB_API_KEY=<your key — add it yourself in the dashboard>
   ```

3. **Work around CinePro's blueprint bug.** Their published `render.yaml` sets
   `NODE_ENV=production`, which makes `npm install` skip devDependencies. `@types/node`
   never installs and the TypeScript build dies with ~30 errors like
   `Cannot find name 'process'`. Setting `NPM_CONFIG_INCLUDE=dev` fixes it.

4. **Point Movway at it.** Settings → Streaming backend → the https URL → **Test
   connection**. It should report the backend's name and version. The watch page then uses
   the native player automatically.

### Worth weighing first

Render's free plan sleeps after ~15 minutes idle, so the first title after a break waits
~50s on a cold start — genuinely irritating on a TV. Starter (~$7/mo) stays warm. A
**Cloudflare Tunnel to a machine at home** is also a strong option: free, a real https
hostname, and no cold starts. Supabase is **not** viable — it hosts Postgres, Auth, Storage
and Deno edge functions, not a long-running Node server.

**Measured 2026-12-18: the sources block cloud servers.** The fork ran here
(cloud container, unrestricted network) and all 14 of its sources returned
nothing for Inception. Probing the sites it scrapes showed why: Cloudflare 403s
(vixsrc.to, peachify.top, streams.icefy.top), 451 from anyembed, and timeouts
or refused tunnels from api.videasy.net, cloudnestra.com and others. Render is
a cloud server too, so expect the same there. **A machine on a home connection
behind a Cloudflare Tunnel is now the recommended host:** to these sites it
looks like an ordinary viewer.

**Making it the default for every web visitor.** Set
`VITE_STREAMING_BACKEND_URL` (https) in the web host's build environment. Every
visitor then plays through Movway's own player, with no third-party page and no
ads, without opening Settings; a device's own Settings address still wins. The
watch page waits for the backend's answer before mounting anything, and falls
back to the embeds only when it fails or offers nothing playable. Verified in a
browser against a stand-in backend: no iframe, the film played, clicks paused
and resumed it, and no third-party host was contacted.

---

## 5. Where everything lives

| Path | What it does |
|---|---|
| `src/lib/tv.ts` | The remote's keys: Android key codes, held keys, OK and holding OK, where each screen's highlight starts. |
| `src/lib/tvMove.ts` | Which control is one press away, and where the screen settles around it. |
| `src/lib/tvGlide.ts`, `src/components/TvSlide.tsx` | The scrolling itself, and the boxes it moves. See §6. |
| `src/pages/TvTitlePage.tsx`, `src/components/Tv*.tsx` | TV-only screens: a title, its pickers, the on-screen keyboard. |
| `src/lib/tvPlayer.ts` | What the app hands to Android's player and what it hears back. |
| `android/.../PlayerActivity.java` | The TV player's screen, and which key goes where. See §3b. |
| `android/.../WebStage.java`, `res/raw/player_bridge.js` | The source's page, and the script that works its video. |
| `android/.../FrameLink.java`, `res/raw/player_finder.js` | How that script reaches the page, on new and old WebViews. |
| `android/.../ControlsFragment.java`, `PagePlayer.java` | Leanback's controls and the Media3 player they drive. |
| `android/.../PopupGuardPlugin.java` | Refuses ad pop-ups and redirects inside the TV app's WebView. See §6d. |
| `src/components/TopNav.tsx` | Glass navigation bar, the phone tab bar, and Back handling while the remote is in the bar. |
| `src/lib/omss.ts` | Client for the streaming backend. Fetches sources, resolves proxy paths, ranks sources, flags addresses the packaged app can't reach. |
| `src/components/NativePlayer.tsx` | Movway's own player: `<video>` + hls.js, controls that genuinely work, falls through to the next source on failure. |
| `src/lib/providers.ts` | The two embed providers, VidLink and VidCore, and their URL builders. |
| `src/lib/sourceFallback.ts` | When to abandon the default embed for the alternate. Policy only, so it can be read and tested alone. |
| `src/lib/backHandler.ts` | Interceptor chain for the hardware Back button. Innermost surface claims the press first. |
| `src/components/NativeBackButton.tsx` | Wires Android's Back to the router. Walks its own route stack rather than `history.go()`. |
| `src/lib/tmdb.ts` | TMDB metadata. Uses native HTTP on device — see §7. |
| `src/lib/faults.ts` | Turns an error into a cause and a fix, printed on screen. There is no console on a television. |
| `src/pages/WatchPage.tsx` | Chooses between native player and embed; owns episode, source and subtitle state. |
| `src/pages/SettingsPage.tsx` | Backend address, connection test, https warning. |
| `src/index.css` | Design tokens and the `html.tv` ten-foot overrides. |

---

## 6. How the remote works

Rebuilt on 2026-12-26 from two apps the owner supplied, measured frame by frame:
YouTube for TV, and ElephTV, which uses Android's Leanback grids.

- **The highlight stays put and the row moves.** It rests in the second slot of a
  row, and the row's title at the same height on screen, so the eye never has to
  look for it. Each row remembers its card; a new row opens on its first.
- **Scrolling leaves at once and settles softly** (`tvGlide.ts`), about 0.2 s
  along a row and 0.35 s between rows. Browser smooth scrolling eases in as well,
  so every press began with a pause.
- **The graphics chip does the moving**, so a busy processor cannot make it
  stutter. The scroll position jumps to where it is going, and an animation of
  `transform` holds the content back by as much and lets it go. 2.0.0 moved the
  scroll position itself, from script, for every picture.
- **A movement under way is never touched.** The chip runs ahead of a slow
  processor, so changing its animation jerks backwards. The next press moves
  another box around the same content instead (`TvSlide`, three deep) and the
  two add up. Held left or right goes at one speed, so the joins do not show.
- **Because the page is inside a moving box**, `position: fixed` in it is fixed to
  the page, not the screen. Anything over the whole screen goes in a portal to
  `<body>` (`TvPicker`), and a position is read with `topOf`, not
  `getBoundingClientRect`, which includes movement not yet finished.
- **What was slow to draw is gone on the TV:** shadows and transitions in rows,
  and original-size backdrops (now 1280 wide).
- **A held key is paced** (`HELD_STEP`), 150 ms a card, because Android repeats
  twenty times a second. It stops at a row's end and never runs into the menu.
- **The menu bar** is entered with Up from the top of a page, on the section you
  are in, and left with Down or Back. It slides away as soon as the page starts
  down: `TopNav` asks where the scroll is going, not where it has got to.
- **Refused presses are consumed**, or Chromium would move the highlight itself.
- **Markup:** `data-tv-row` and `data-tv-grid` group cards, `data-tv-pin` says how
  the page rests, `data-tv-autofocus` names where a screen starts,
  `data-tv-hold` gives a card a long press, `data-focus-trap` marks a dialog.
- **Back, innermost first.** Dialog, menu, top of the page, previous screen, exit.

To check a change, open the dev server with `?tv=1` at 960×540, which is what a
1080p Android TV reports, and use the arrow keys.

---

## 6b. VidAPI — measured, offered, not trusted

`vaplayer.ru` is the only source that can be told to draw **no controls of its own**
(`controls=false&overlay=false`), which is why it is in the list: everywhere else Movway's
controls float over a second set that the remote cannot reach.

It has never been seen to play. Measured 2026-08-27 from this machine:

- Five loads, three titles — including `tt23779058` from VidAPI's own documentation and
  Fight Club, **both confirmed present in its published ID lists** (`/ids/movie_list_imdb.txt`).
- Framed and top-level, controls on and off, parameters forwarded correctly.
- Every load returned **HTTP 200** and rendered a spinner. Not once did a `<video>` element
  appear, and no request to any stream-resolution API was ever issued.

What it actually is: a wrapper. `vaplayer.ru` serves a shell that nests the real player at
`nextgencloudfabric.com` and injects an ad script from a disposable `.cfd` domain plus
histats analytics. **That ad script would ship inside the APK** if this source is used —
weigh that before promoting it.

Its first inline script is a sandbox detector, not a domain whitelist: it blanks the page if
the origin is opaque or `localStorage`, `document.cookie` or Blob URLs throw. Movway's frame
is not sandboxed, so it passes — that guard is not why it fails.

Consequences in code:

- `autoFallback: false` keeps it out of the automatic chain, so a viewer whose source just
  failed is never handed a frame that stays black. It is still selectable by hand, and the
  catalogue endpoints on `vidapi.ru` do work, so it may play on another network.
- `hidesOwnControls: true` makes Movway's chrome rest at `opacity-70` instead of `40` —
  with nothing underneath, ours are the only way to control anything.
- `parseTelemetry` reads its field names (`player_status` / `player_progress` /
  `player_duration`) and translates `completed` to `ended`. Its `player_status` is the only
  source that states paused outright rather than leaving it to be inferred.
- It still accepts **no inbound commands** — no `postMessage` receiver is documented and none
  was found. Pause is still frame-unload, seek is still a reload with `resumeAt`.

## 6c. vidsrc.mov — the default, by request, unproven

The owner asked for vidsrc.mov as the main source, so it is first in
`VIDEO_PROVIDERS` and is what a device with no saved choice plays. A source
picked by hand in the past is still remembered and still wins.

From its published API: `/embed/movie/{id}` and `/embed/tv/{id}/{s}/{e}`, TMDB
ids bare, no key. `?sub.info=` takes a URL to a JSON subtitle list, not a
language, so Movway's subtitle picker is off for it. No start offset, autoplay
or telemetry is documented, and anime is listed as unsupported.

Measured 2026-10-27 from the development sandbox — two films and an episode,
framed and top-level:

- **It never played.** The title resolves behind a play button, but in nine
  clicks no stream request went out and no `<video>` got a source.
- **Clicks open pop-up windows** — a YouTube video, shopping sites — from two
  ad-network scripts on vidsrc.mov's own page. It is a wrapper: vidsrc.mov
  frames vsembed.ru, which frames the real player on a third domain.
- **It cannot be sandboxed.** A sandboxed frame is the one way to forbid its
  pop-ups, and it detects one and refuses to load.
- **It reports nothing.** No messages reach Movway, so the stall watchdog would
  have declared it dead twenty seconds into every film and switched to VixSrc.
  `reportsPlayback: false` exempts it, which also means a vidsrc.mov that truly
  fails is not abandoned automatically. The watch page says so under the
  player and points at the source picker.

Re-measured 2026-12-18 from a different network, it **did** play (a stream
loaded and ran) with no pop-ups in eight clicks, though its ad scripts still
loaded. Ad networks rotate and cap by visitor, so neither run is the rule.
What its pop-ups do on a TV is now handled by the guard in §6d.

## 6d. Ads, pop-ups and the pop-up guard

Every embedded source makes money from ads, and the players are built so the
page that embeds them cannot remove them. Measured 2026-12-18, Inception,
framed exactly as Movway frames them, four clicks per run, two runs, with a
browser that does not announce itself as automated:

| Source | What it does | Plays from the test network | Accepts a sandbox |
|---|---|---|---|
| vidsrc.mov | Loads ad scripts from throwaway domains (`.rest`, `tagivi.com`, others) and a tracker. Opened pop-ups on most clicks in October; none in December. | yes in December, no in October | no: "This content can't be embedded in a sandboxed frame" |
| VidLink | Loads intellipopup.com, a pop-under network, plus adscore, Yandex Metrica and Clarity. Opened a window on the first click in both runs. | yes | no: "Please Disable Sandbox" |
| VidCore | No third-party ad network, but its own page carries a pop-under routine built to beat blockers: an ad-blocker bait element, a fallback that opens the ad by submitting a hidden form to a new tab, and a fresh `window.open` borrowed from a throwaway iframe when the page's own has been replaced. | blocked by Cloudflare | not testable |
| VidAPI | Ad scripts from throwaway domains (`.cfd`, `.rest`) and histats. | never (see §6b) | no: "Playback blocked" |
| VixSrc | Only Cloudflare's bot check loaded. | blocked by Cloudflare | not testable |
| VidMario (added 2026-12-19, by hand only) | Ad scripts from throwaway domains (`.cfd`, `.rest`) beside a Cloudflare check. Documents `PLAYER_EVENT` telemetry and `SET_TIME` commands, neither seen yet. | no: sat on "Fetching media" for a minute | no: "This site broke the player" |

**On the web there is no fix from Movway's side.** A cross-origin iframe's
clicks are its own; the browser's pop-up blocker lets a pop-up through when it
follows a click; a JavaScript wrapper around `window.open` is exactly what
VidCore's routine is written to get around; and the one real control, the
`sandbox` attribute, makes three of the five refuse to play. A viewer on the
web can install uBlock Origin. The ad-free path is the streaming backend (§4):
the native player plays the stream itself, with no third party's page in it.

**In the TV app the WebView is Movway's, so it can refuse.**
`PopupGuardPlugin` (registered in `MainActivity`) does two things below
anything a player's scripts can see or detect:

1. Switches multi-window support on and declines every `onCreateWindow`, so
   `window.open`, `target=_blank` links and pop-under form submissions get
   nothing. Before, with multi-window off, the WebView loaded a pop-up's
   address in place of the app.
2. Cancels any navigation of the app's own page off `https://localhost`
   through Capacitor's `shouldOverrideLoad` hook. Before, Capacitor passed
   such addresses to Android, which opened a browser over the app, or the Play
   Store for `intent:` and `market:` links. The decision lives in
   `NavigationPolicy`, plain Java with JVM unit tests.

Players load in iframes, which neither path involves, so playback is
unaffected. `WebStage` refuses the same two things for the TV player's page.
Each refusal is logged: `adb logcat -s MovwayPopupGuard`.

**Screen guard (web).** `GuardedEmbedPlayer` covers the
embed with a transparent layer that takes every click, so none reach the
source's page, where its click-ads listen, and draws Movway's controls on top.
With no commands to send, the controls work through the URL as in August:
pause unloads the frame, play reloads it at the stopped position (`startAt`),
seek reloads it at the target, and scrubbing commits only once the handle
settles. Enabled per source by `VITE_SCREEN_GUARD_SOURCES`; staging guards
VidCore, VidLink and VidAPI and leads with VidCore
(`VITE_DEFAULT_PROVIDER=vidcore`). VidAPI is asked to draw no controls of its
own (`controls=false`) and seeks with `resumeAt`, so behind the guard only
Movway's controls show; it has still never been seen playing (see 6b).
The owner confirmed VidCore plays behind the guard, with the visible reload
on every pause and seek. That reload cannot be avoided: VidCore's player reads
`{ command }` messages, but its `play`, `pause`, `seek`, `volume` and `mute`
branches are empty, and only `getStatus` answers (time, duration, playing).
It does send real `timeupdate` telemetry, so the clock and scrub bar are true. In a browser test,
three clicks on a guarded VidLink opened no pop-ups (unguarded, its first click
always did). The catch: sources that only start after a click inside them
(VidLink, measured; vidsrc.mov's play button) never start behind the guard, so
it has a "Player not starting? Let me tap it" escape that lifts it for the
title. It stays lifted across Movway's reloads, because VidLink needs a tap
inside it on every load: seeking reloads it at the new `startAt` (its code does
honour `startAt` over saved progress when it is above 1), then "Tap the video
to continue" asks for the tap that restarts it. A new title or source is
guarded again, and "Turn the guard back on" restores it by hand.
Whether VidCore starts on its own is unknown: Cloudflare blocks it from the
test network.

### Sandboxed sources (2026-12-22)

`VideoProvider.sandbox` puts a `sandbox` attribute on a source's frame, so the
browser itself refuses pop-ups and redirects. It is set on **VidZee** and
**AnyEmbed**, which keep playing with it. They use their own controls, so
pausing and seeking do not reload anything, and they are not in
`VITE_SCREEN_GUARD_SOURCES`. It does not remove ads drawn inside the player.

Every source was tried in a sandboxed frame from the development network:

| Result | Sources |
|---|---|
| Plays | VidZee, AnyEmbed |
| Swaps the film for its own homepage after a few clicks | NHD (nhdapi.com), left out |
| Refuses, and says so | vidsrc.mov, VidLink, VidAPI, VidMario, VidRock, VidNest |
| Never played there, sandboxed or not | VixSrc, VidCore, Icefy, Tulnex, Peachify, Videasy |

AnyEmbed's code objects to being sandboxed and offers to whitelist a domain. It
does not enforce that today; if it starts, use VidZee or ask them.

Fullscreen works in the sandbox. Neither source honoured `startAt`. Staging
leads with VidZee (`VITE_DEFAULT_PROVIDER=vidzee`).

## 6e. Watch party (2026-12-23)

A room reached by `?party=CODE` on a watch page. The host's play, pause, seek
and episode changes are followed by everyone; there is a chat beside the video.

- **Server:** Supabase project `movway-party` (`lofvvzykdorkqrxnfsci`, free plan,
  London), Realtime broadcast and presence on a public channel. No tables, no
  accounts, nothing stored. The random code is the only key, and guests are
  trusted: someone with the link could forge host messages.
- **Switch:** needs `VITE_PARTY_URL`, `VITE_PARTY_KEY` (the publishable key) and
  `vidcore` in `VITE_SCREEN_GUARD_SOURCES`. Without all three it is hidden.
- **Why VidCore only:** Movway can pause and seek only behind the screen guard,
  by reloading the frame, and VidCore restarts by itself. VidLink wants a tap
  after each reload. VidZee and AnyEmbed take no commands or start time.
- **Sync:** `PartyState.action` changes once per host action, and a guest reloads
  only when it does. A 10 second beat carries the host's position, used for
  late joiners and the "seconds behind" note, never to force a reload.
- **Host reload** resumes from `sessionStorage`. Joining always takes a click,
  because browsers block sound without one.
- **Known gap:** VidCore's own auto-next moves to the next episode without
  telling Movway. Use Movway's Next button in a party.
- Free plan limits: 200 people connected, 100 messages a second, across all rooms.
- **Kept awake by a job.** Supabase pauses a free project after a week with little
  database activity, and Realtime does not count. `.github/workflows/keep-party-awake.yml`
  calls `public.keep_awake()` (returns the time, nothing else) four times a day.
  GitHub stops such jobs after 60 days without a commit; the Actions tab restarts it.
- Tested with two browsers over the live room, but with a stand-in for VidCore,
  which refuses the development network.

Code: `src/lib/watchParty.ts`, `src/hooks/useWatchParty.ts`,
`src/components/WatchParty.tsx`, and the party section of `WatchPage.tsx`.

### Voice and video call

"Join call" in the party panel. Sound and picture go straight between browsers
(WebRTC, up to 6 people); the party's room only introduces them.

- **No relay (TURN) server.** Two people whose networks both refuse direct
  connections see "Can't connect". Fixing that needs a paid or metered service,
  added to `ICE_SERVERS` in `src/lib/partyCall.ts`.
- **One message per side.** Network candidates are gathered first, then sent
  together, and mute and camera swap tracks in place. This keeps under the
  room's 100 messages a second.
- **Never put changing state in presence.** Supabase removes anyone who updates
  theirs more than 5 times in 30 seconds. Mute and camera go by broadcast
  (`devices`), and are sent again when someone arrives.
- Someone who drops out is kept for 6 seconds in case they are reconnecting.
  Supabase itself takes about 2 seconds to report a departure.
- The film's sound comes from another site's frame, so Movway cannot lower it
  while people talk. Headphones avoid the echo.
- Tested with three browsers and simulated cameras on one machine, not yet
  between two homes.

Code: `src/lib/partyCall.ts`, `src/hooks/usePartyCall.ts`,
`src/components/PartyCall.tsx`.

## 6f. What the main website offers (2026-12-25)

`netlify.toml` holds the main site's settings, staging's are in Vercel, and the TV
app's are in the `build:tv` script (§6g). `VITE_SOURCES` limits it to VidCore (screen guard), VidZee
(sandboxed) and VidSrc, tried in that order. VidSrc is the only one that still
opens ads on click. The other sources remain in `src/lib/providers.ts`: add an id
to the list to bring one back.

VidCore moved from `vidcore.io` to `vidcore.to`. Movway only listens to messages
from the address a source is on, so progress and watch party need the new one.

## 6g. VidMario and Videasy, TV app only (2026-12-30)

Both are in `build:tv`'s `VITE_SOURCES`, at the owner's request, and not on the
website. Neither is ever switched to by itself (`autoFallback: false`), because
neither has been seen playing a title yet.

- **VidMario** loads and Movway's controls reach its page (WebView 109; the page
  also runs in Chromium 90). From the development network it stays on "Fetching
  media" beside a Cloudflare check. No sandbox: it refuses one.
- **Videasy** is sandboxed and has no ad scripts. Its own visitor check ("Cap")
  passes only sometimes from the development network, with 401 the rest of the
  time ("No playable source"). When it passed, the title was found and the
  controls had its video, but no picture arrived within a minute. On its demo
  film (`?demo=1`) play, pause, seeking and full screen all work.
- **Videasy needs functions older WebViews lack** (`Object.hasOwn`,
  `structuredClone`, `AbortSignal.timeout`, `AbortSignal.any`, the last from
  116). `fillGaps` in `player_bridge.js` supplies the missing ones on its page
  only. Without it: blank in Chromium 90, no title found in 109. With it: 97 and
  109 find titles. In 90 and 92 its check falls back to a slow method and had
  not finished after a minute.
- **Videasy is blank on the emulator whatever is done.** Without KVM the emulated
  processor gets `undefined & 1` wrong (non-zero), which its page depends on.
  Real browsers of the same version are fine; test it there.

## 7. Traps that cost real time

- **An http backend silently fails on the TV.** The packaged app serves itself from
  `https://localhost` with mixed content disabled, so a plain `http://` address is blocked
  before a request is made — and works perfectly in a desktop browser. Settings warns now.

- **The preview server serves a stale bundle.** Several browser checks were run against an
  old build without noticing. Always `rm -rf dist`, rebuild, restart preview, and confirm
  the bundle hash in the page before trusting a result.

- **The native build uses HashRouter.** Deep paths must be `/#/watch/movie/603`. Navigating
  to `/watch/movie/603` silently renders Home, which makes tests look like they passed on
  the wrong page.

- **Gradle rejects the default JDK.** Java 25 is installed and Gradle 8.11 can't read it.
  Every APK build needs `export JAVA_HOME=$(/usr/libexec/java_home -v 21)` first.

- **Node 22 shadows jsdom's localStorage.** Node defines a global `localStorage` that needs
  a launch flag, so storage throws under test while working in a browser.
  `src/test/setup.ts` installs an in-memory one.

- **Every seek reloads the provider's page, so seeks must be rationed.** A range input's
  `onChange` fires on each step of a drag and on every D-pad press; wired straight to a seek
  it issued hundreds of page loads in seconds and got the viewer's own IP blocked by
  Cloudflare. `EmbedPlayer` commits a scrub only after the handle settles. Any new control
  that reloads the frame needs the same treatment.

- **A source refusing one browser profile is not the same as refusing the network.** A block
  seen in Safari and Chrome was absent in a clean Chromium profile playing the same title, so
  clearing site data for the source usually restores it. Movway moves to the next source after
  20s of silence regardless.

- **A blocked source renders its own page inside the frame, and cannot recover there.**
  Cloudflare challenges do not run in a cross-origin iframe, so once the source refuses a
  network the embed shows that refusal forever. Clearing it means visiting the source
  top-level in a browser and passing the check. `EmbedPlayer` says so on screen after 20s of
  silence rather than leaving a third-party error page unexplained.

- **`npx tsc --noEmit` checks nothing.** `tsconfig.json` has `"files": []` and only project
  references, so that command silently passes with real type errors present. It hid three.
  Use `npm run typecheck` (`tsc -b --noEmit`), which is now a script.

- **A provider's docs are not its behaviour.** VixSrc's telemetry shape differs from what it
  publishes. Measure against the live player before building on a documented contract.

- **TMDB needs native HTTP on device.** Cross-origin fetches from `https://localhost` fail
  in the packaged WebView. TMDB requests go through the platform's HTTP stack on Android and
  plain `fetch` on web.

---

## 8. Building and shipping

The APK is committed to `download-site/movway.apk` and served from a Vercel deploy with that
folder as its root. Version lives in three places and they must move together:
`package.json`, `android/app/build.gradle` (`versionCode` and `versionName`), and the chip
in `download-site/index.html`.

```bash
# checks — all must pass before shipping
npm run typecheck     # tsc -b; plain `npx tsc --noEmit` checks NOTHING here
npm run test          # 233 tests
npm run lint
npm run build

# TV build and APK (JAVA_HOME is mandatory)
export JAVA_HOME=$(/usr/libexec/java_home -v 21)
npm run tv:apk        # build:tv → cap sync android → gradlew assembleRelease

# ship (needs Movway's signing key, below)
cp android/app/build/outputs/apk/release/app-release.apk download-site/movway.apk
node scripts/release-manifest.mjs   # version.json — MUST run, or no device is offered the update

# verify the APK actually contains the change before trusting it
unzip -q app-release.apk 'assets/public/*' -d /tmp/check
grep -rho "some-string-from-your-change" /tmp/check/assets/public/assets/*.js | wc -l
```

---

### The signing key

Android installs an update only over a copy signed with the same key. Every APK
up to 1.9.0 was signed with one computer's debug key (SHA-256 `f928b209…`), and a
build from any other computer could not go over it. From 2.0.0 there is a key of
Movway's own (`502d9884…`), held by the owner as `movway-release.keystore` and
`keystore.properties`. **Ask the owner for both files and put them in `android/`
before building a release.** Git ignores them there; the repo is public, so they
must never be committed. `release-manifest.mjs` refuses an APK signed with
anything else.

Going from 1.9.0 or older to 2.0.0 therefore takes one uninstall, which also
clears that TV's My List and Continue Watching.

### Staging, before anything reaches main

- **Website: https://movway-staging.vercel.app** — the Vercel project
  `movway-staging`, building the app (Vite, repository root, `dist`) from a
  chosen branch and deployed as that project's production, so it opens without
  a Vercel login; its previews stay login-protected. Redeploy it to a newer
  commit or branch from Vercel or with a production deployment of that ref.
  Do not use the `movway` project for this: it is rooted at `download-site/`,
  so its previews show the APK download page, not the app.
  Its `VITE_STREAMING_BACKEND_URL` is set to the Render CinePro Core
  (`https://cinepro-core-5kv0.onrender.com`), so staging asks that backend
  first, and `VITE_STREAMING_BACKEND_ONLY=true` turns the embed fallback off
  there: the watch page plays CinePro's stream in Movway's own player or says
  "No stream found", and never loads a source's player. As of 2026-12-18
  CinePro answers "no sources" for every title tried, so staging plays nothing.
- **TV app.** `npm run tv:staging` builds `app-staging.apk`: package
  `app.movway.tv.staging`, named "Movway Staging", signed with the debug key.
  It installs beside the real app rather than over it, so its storage, lists
  and signing are its own. Sideload it, test, uninstall. It is never copied
  into `download-site/`.

## 8b. How the in-app updater works

Movway is sideloaded, so nothing updates it. `Settings → Updates` checks for a newer build and
installs it on the device.

- `download-site/version.json` is the manifest, generated by `scripts/release-manifest.mjs`.
  It refuses to run if `package.json` and `build.gradle` disagree, because a manifest claiming
  a version the APK does not carry puts every device in a loop: install, still report the old
  version, be offered the same update again.
- The default source is the repo itself — `raw.githubusercontent.com/samog76/movway/main/
  download-site/version.json`. It is public, it is already where shipping pushes the APK, and
  it needs no deploy of its own to be current. Settings can point elsewhere.
- `UpdatePlugin.java` does what the WebView cannot. It downloads the build, checks
  it (hash, package, version, signing key), and installs it through Android's
  `PackageInstaller`, which reports back. Before 2.0.0 it opened the file with an
  intent and heard nothing, so a refused install looked like a dead button.
- `requestInstallPermission` opens the switch for "install unknown apps" and
  answers when the viewer comes back, so the update carries on by itself.
- Each failure has a code (`UpdateFault` in `src/lib/updater.ts`) and a sentence
  saying what to do. `OTHER_KEY` is the one that needs an uninstall.
- Installing closes the app. Android 9 and older let it reopen itself
  (`UpdatedReceiver`); newer versions refuse, so the screen says to open it again.
- Local plugins are not auto-discovered: `MainActivity.onCreate` calls
  `registerPlugin(UpdatePlugin.class)` before `super`. Without it the web layer's calls
  silently resolve to nothing.
- Version comparison is numeric per segment, not string order — "1.10.0" must beat "1.9.0".
  Version *code* wins when both sides have one, since that is what Android orders installs by.

Tested on an emulator: permission refused and granted, a silent update, one with
Android's confirmation accepted and cancelled, a damaged file, a missing file,
another key, and nothing newer.

## 8d. Testing on an Android TV emulator in a cloud container

There is no KVM, so it is slow, but it runs the real app. What it took:

- An API 33 x86_64 image at `wm size 960x540; wm density 160`, `-gpu swangle`
  (the default software renderer crashes on video), and
  `ro.hw_timeout_multiplier=12` or Android kills the app as unresponsive.
- `adb shell input keyevent` for the remote: 19–23 for the D-pad, 4 for Back, 85
  for play/pause. `dumpsys media_session` shows the player's true state.
- A throwaway copy of the project that trusts the container's proxy certificate.
  The release build must not.
- A small https server with test pages; the real sources are too slow here to
  test timing against.

## 8c. Reverse engineering with REA

The `reverse-engineer-anything` skill (rea-agents 6.8.0) lives in
`.claude/skills/`. It is for questions this repo's source cannot answer: what a
shipped APK actually contains, or what a provider's player does at runtime.
For Movway's own code, read the source.

The skill is instructions only. `scripts/setup-rea.sh` installs what it drives:
Node 24 (REA refuses the image's Node 22.22), the `rea` CLI and MCP server,
the JADX headless MCP JAR and Apktool 3.0.3, then registers `rea` with Claude
Code. Cloud containers are discarded between sessions, so put this line in the
environment's setup script to have it on every start:

```bash
bash /home/user/movway/scripts/setup-rea.sh
```

Measured working: `rea inspect-android-package download-site/movway.apk` reads
the package through JADX. The static JavaScript analyser did **not** finish the 1 MB
minified bundle inside the APK: it hit its default 5-minute deadline, and again at 20
minutes with a 4 GB worker heap. Read Movway's own logic from `src/`; save REA's
JavaScript analysis for smaller third-party scripts.

## 9. Worth doing after the backend is up

- **Subtitles are WebVTT only.** SRT and ASS from the backend are filtered out rather than
  converted, so those titles show no subtitle option.
- **History has no screen.** My List now exists (`src/lib/myList.ts`, `/list`), saved on
  the device like Continue Watching; a viewing history page does not.
- **Quality switching reloads the stream.** It swaps the source rather than using the HLS
  variant ladder, so it restarts from position zero.
