# Camra_Geogssr

A Chrome (Manifest V3) extension that extracts the round's coordinates from
GeoGuessr's own network traffic, snaps them to a chosen precision, and offers
placement modes, a red-dot assist, streamer mode, rebindable hotkeys and
auto-play.

## Install (unpacked)

1. Unzip this folder somewhere permanent.
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select this folder.
5. Open GeoGuessr and click the extension icon to configure.

## Default hotkeys

| Key | Action |
|-----|--------|
| **P** | Place the pin at the extracted coordinate, snapped to your decimal precision |
| **G** | Same as P, then submit the guess with a randomized human delay |
| **S** | Score-target placement: random point inside the radius that yields your chosen score |
| **D** | Toggle a red dot on the exact answer (places nothing — you click the map yourself) |
| **R** | Toggle streamer mode instantly |
| **O** | Cycle the target score (5000 → 4950 → 4900 → 4850 → …) |
| **A** | Toggle auto-play |

Every one of these is **rebindable** — see below.

## Popup options

- **Enable** — master switch for all hotkeys.
- **Decimal places (0–6)** — coordinate snapping precision:

  | dp | accuracy |
  |----|----------|
  | 0 | ~111 km |
  | 1 | ~11 km |
  | 2 | ~1.1 km |
  | 3 | ~110 m |
  | 4 | ~11 m |
  | 5 | ~1.1 m |
  | 6 | ~11 cm |

- **Target score** — 5000 / 4950 / 4900 / 4850 tiers. Used by **S**.
- **Red dot only (no place)** — enables the assist dot mode.
- **Hide status panel permanently** — removes the bottom-left panel completely.
  Hotkeys and placement keep working; only the readout disappears.
- **Streamer mode** — see below.
- **Auto-play** — see below.

## Rebindable hotkeys

In the popup, every action has a key button. Click it, the button turns red and
reads `press...`, then press the key you want. The key is saved immediately and
pushed to the open GeoGuessr tab.

- Press **Escape** while listening to cancel.
- Assigning a key that another action already uses clears that other action
  (it shows `-`), so two actions never fight over one key.
- **Reset to defaults** restores P / G / S / D / R / O / A.
- Modifier keys alone (Ctrl, Shift, Alt, Meta) are ignored as bind targets.

Binds are stored in `chrome.storage.sync` and the current map is shown in the
on-screen panel as `binds : P place / G guess / ...`.

## Streamer mode

Everything this extension draws is hidden from any screen capture, so OBS, OBS
browser sources, Discord screen share and desktop recorders see a clean game.

- The bottom-left status panel is hidden.
- The red dot is cleared and disabled while the mode is on (pressing the dot key
  reports `dot blocked (streamer mode)`).
- The extension keeps working: place, guess and score-target still function.

### Mask bottom-right map area

Sub-option of streamer mode. Draws a plain opaque block over the bottom-right
corner of the page, covering the minimap area so no map state is visible on
stream. Toggle it off if you want the minimap visible but the panel hidden.

Both elements are ordinary DOM nodes (`display:none`, or an opaque block), so
capture software sees only what the page renders — there is no separate surface
for a recorder to pick up.

## Auto-play

Auto-play drives a whole session without input. When enabled it:

1. **Starts games** — looks for `next-round`, `play-again`, `continue`,
   `play` and `start-game` buttons (by `data-qa` first, then by visible text in
   English and French) and clicks them with a human-like
   mouseover → mousedown → mouseup → click sequence and jittered delays.
2. **Waits a human amount of time** — the guess lands 5–16 seconds after the
   round's coordinates arrive, randomized per round.
3. **Moves the camera** — dispatches jittered pan, pitch and zoom steps to the
   live `google.maps.StreetViewPanorama` instance (hooked in the MAIN world),
   with occasional small position nudges. Heading, pitch and zoom are all
   randomized per step so no replay shows a mechanical pattern.
4. **Guesses with the score-target engine** — so scores vary instead of being
   a wall of perfect 5000s.
5. **Advances** — clicks the next / replay button 6–12 seconds after the guess
   resolves, then repeats.

Per-round state is keyed on the coordinates, so a round is only guessed once and
the next-round click only fires once per transition. The panel shows
`auto : running` / `auto : guessed` while it is active.

Auto-play respects **Streamer mode**: with both on, nothing is drawn and the
whole session runs invisibly.

## How the score-target radius is computed

GeoGuessr scores a round with:

```
score = 5000 * exp(-10 * distance / mapSize)
```

This build inverts that to get the maximum distance that still yields a given
score, then places the pin at a uniformly random point inside that disc:

```
distance = (14916.862 / 10) * ln(5000 / score)   // km, world map size
```

So score-target at 4950 lands within a few hundred metres, at 4850 a bit wider —
a deliberately imperfect, human-looking score instead of a perfect 5000.

## On-screen panel

Bottom-left during a round (hidden by streamer mode or by the permanent hide
option):

```
Camra_Geogssr v2.5
status : coords found
raw    : 48.384107, -89.251002
snapped: 48.38411, -89.25100  dp=5
target : 5000 pts  (~0 m radius)
place  : ok (gm click)
auto   : running

binds  : P place / G guess / S score / D dot / R stream / A auto
made by 1skf on discord
```

## License system

Camra_Geogssr is licensed per machine. The popup shows the state and the
on-screen panel shows a `license :` line.

### How it works

1. **HWID** — on first run the extension computes a SHA-256 fingerprint from
   user agent, language, CPU cores, device memory, screen size, colour depth,
   pixel ratio, timezone, a canvas hash and the WebGL vendor/renderer string.
   It is stored in `chrome.storage.local` as `ppHwid` and never leaves the
   machine except to the license server.
2. **Sign in** — the popup opens the server's `/auth/google/start` flow. Google
   returns to `/auth/google/callback`, the server mints a session JWT and
   redirects to `license-callback.html?session=…&hwid=…`, which hands the token
   to the background worker. The token is a signed session, not the Google one.
3. **Free tier** — `FREE_GUESSES` (default **3**) placements are allowed per
   HWID. Every placement, score-target placement and auto-play guess consumes
   one. When the counter hits zero the server answers `402` and the extension
   refuses to place, showing `paywall: out of free guesses`.
4. **Paid tier** — Stripe Checkout for monthly / yearly / lifetime. On
   `checkout.session.completed` the server mints a key, binds it to the
   `client_reference_id` (the HWID), and the license becomes unlimited.
5. **Manual keys** — `POST /admin/key` with the `X-Admin-Secret` header mints a
   key for a given plan. The user pastes it into the popup and clicks
   **Activate key**. A key binds to the first HWID that activates it.

### Server

`license/server.js` — zero dependencies, Node 18+.

```bash
cd license
cp env.example .env      # then fill it in
node server.js
```

Endpoints:

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | liveness + configured plans |
| GET | `/auth/google/start` | begins OAuth, needs `redirect` and `hwid` |
| GET | `/auth/google/callback` | exchanges the code, redirects back with a session |
| POST | `/license/status` | plan, remaining, used, expires |
| POST | `/license/consume` | spends one guess, `402` when exhausted |
| POST | `/license/activate` | binds a key to the caller's HWID |
| POST | `/stripe/checkout` | creates a Checkout session |
| POST | `/stripe/webhook` | signature-verified, mints and binds a key |
| POST | `/admin/key` | manual key minting, `X-Admin-Secret` required |

Required environment: `JWT_SECRET`, `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
`ADMIN_SECRET`. The Google redirect URI must match `BASE_URL` exactly.

### Extension files

- `license-client.js` — HWID, API calls, gating logic (loaded by the worker).
- `background.js` — service worker, owns session storage, answers
  `pp-license-state`, `pp-license-consume` and `pp-license-action`.
- `license-callback.html` / `license-callback.js` — the OAuth landing page.

### Honest limits

The HWID is a browser fingerprint, not a hardware attestation. A determined
user can spoof it and re-farm free guesses. What it does do is stop casual
sharing of one licence across many machines. Client-side gating can also be
bypassed by editing `content.js` — the server only enforces the counter, so a
patched client that skips `licensedPlace()` still works offline. Treat this as
licence accounting for honest users, not as DRM.

## Architecture

- `xhr_inject.js` — runs in the page's **MAIN** world. Hooks `XMLHttpRequest`
  and `fetch`, reposts every response body, holds the live `google.maps.Map`
  and `google.maps.StreetViewPanorama` instances, and implements pin placement
  (project the coordinate to a pixel and dispatch real mouse events at that
  element), the red-dot overlay (`OverlayView`), and human camera motion
  (`setPov` / `setPosition`).
- `content.js` — runs in the extension's isolated world. Parses coordinates out
  of the posted payloads, applies precision rounding and score-targeted
  offsets, bridges to the MAIN world for placement and motion, renders the
  panel, handles streamer mode and the corner mask, runs the auto-play state
  machine, and dispatches the rebindable hotkeys.
- `popup.html` / `popup.js` — settings UI, hotkey capture, persisted in
  `chrome.storage.sync`.

## Notes

- Placement requires the round's API response to have arrived; the panel shows
  `waiting for round data` until it does. Moving the panorama speeds this up.
- Coordinate extraction uses the known GeoGuessr payload paths with a recursive
  fallback, so a client update that reshapes the JSON usually still works.
- Auto-play's button discovery is text-and-attribute based. If GeoGuessr renames
  its end-of-round buttons, add the new `data-qa` value to `NEXT_SELECTORS` in
  `content.js`.
- The corner mask is fixed at 520×400 px anchored to the bottom-right.
- Camera motion needs the panorama hook to land. It polls every 400 ms and also
  falls back to scanning React props for an object exposing `setPov`.

---

made by 1skf on discord
