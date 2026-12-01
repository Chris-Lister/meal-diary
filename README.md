# Meal diary ("Paola's meals")

A small personal web app for one iPhone: a month calendar where you photograph each meal, give it a score out of 5 and a comment, then share a summary of a week (or any dates) through the iPhone share sheet.

- Opened in Safari, then Share → Add to Home Screen. Not on the App Store.
- Static files only, served by GitHub Pages. No server, no accounts, no analytics, no third-party scripts.
- All meals and photos are stored on the phone (IndexedDB). Use Backup → Export to keep a copy.
- The app never sends anything itself; the person using it chooses where to share.

## How it works

Open `https://chris-lister.github.io/meal-diary/` in Safari, then **Share → Add to Home Screen**. Tap a day to add a meal, photo, score and comment. Use **Send to Paola** to choose dates and share a picture or text. The app opens your share sheet; you choose the recipient and send it yourself. Pictures keep dish names and comments in full. Each picture is 1080 pixels wide, at most 8000 pixels tall and contains up to ten meals. Rows grow with the text; exceptionally tall meals continue on the next picture. Text sharing also keeps the full words.

The bottom calendar bar contains **Add today’s meal** and **Send to Paola**; **Backup** is at the top left. Meals need a photo, name, score or comment before Save becomes available. Leaving a changed editor with Back or browser history asks whether to keep editing or discard the changes. The current draft saves its first change immediately, debounces further typing by 400 ms, and flushes on reload or when the app goes into the background. Returning to the same editor restores it; the calendar offers Continue or Discard for an unsaved meal. Save and confirmed Discard clear the draft. Drafts stay on this phone and are not included in backups.

The app is plain HTML, CSS and JavaScript, with no build step or external dependencies at runtime. All paths are relative so it works under `/meal-diary/`. A service worker caches the app shell after the first successful visit for offline use. It refreshes same-origin resources from the network, with a three-second timeout and a cached fallback.

## Where data lives

Meals and compressed JPEG photos live only in Safari's IndexedDB on this phone (`meal-diary`, version 1). Nothing is uploaded. The app asks Safari to preserve storage after the first meal, but Safari may still clear data, and clearing website data removes the diary. **Backup → Export backup** saves a JSON copy, including photos, through the share sheet or as a download. With five or more meals, the diary reminds you after 14 days without a backup (or if you have never made one). **Not now** hides the reminder for seven days.

The database remains version 1 with its original `meals` and `meta` stores. New, edited and imported photo fields use inline `{ bytes: ArrayBuffer, type }` data to avoid WebKit’s IndexedDB Blob lifetime issue. Existing v1/v2 Blob photos remain readable without rewriting their records; an edit converts them to bytes before writing. The draft uses the existing `meta` store under `draft`. Backup files remain version 1 with data URL images.

New photos are JPEGs at quality 0.8 with a maximum long edge of 1440 pixels; thumbnails remain 360 × 360. Exports resize older oversized photos and split at 120 meals or 60 MiB per file, safely below the import limits. Each numbered part is a complete version 1 backup and can be restored independently. All parts share together in one share sheet. Select multiple files when importing to restore the whole diary with one combined result.

Imports validate every selected file, meal and image before making any changes. They merge by meal ID, replacing an existing meal only when the imported version is newer. Supported image data in backups is JPEG, PNG or WebP, under 8 MiB per image; imports normalise photos to bounded JPEGs. A backup import is limited to 200 MiB and 10,000 meals. Deleting meals affects this phone only, not exported files.

When file sharing is unavailable, pictures and backups download instead. Text sharing falls back to the clipboard (or selectable text if clipboard access is unavailable). If iOS expires the share permission, **Tap to share** retries the same prepared pictures, text or backup files. A cancelled or failed share does not count as a backup. Browser download completion cannot be verified: move the file somewhere safe before relying on it. Multiple summary images or backup parts may require allowing multiple downloads in browsers without file sharing.

## How to test

Dependencies are already installed in this worktree. No build is needed. Start a local server:

```sh
python3 -m http.server 8774 --bind 127.0.0.1
```

Open `http://127.0.0.1:8774/`. Stop your own manual server before running tests; Playwright starts its own server on the same port. This worktree uses port 8774; leave the other project on port 8765 running.

On this Mac, heavy commands must use the shared queue:

```sh
MEALS_TEST_PORT=8774 ~/bin/heavy-run -- npx --no-install playwright test --workers=1
~/bin/heavy-run -- node scripts/make-icons.mjs
```

Tests use the installed WebKit browser only, iPhone 13 and iPhone SE, one worker, one browser at a time and no retries. Each app test uses a fresh persistent profile in ignored test output: this Mac's WebKit 2388 cannot store IndexedDB Blobs in temporary contexts. The screenshot helper suppresses Playwright's empty inline style injection; the app's CSP remains enforced and every violation fails the test. They check local-only requests, CSP, the meal lifecycle, sharing, backups, offline use, dates and responsive layout, plus a 15-iteration photo edit journey, legacy Blob compatibility, draft reload/background recovery and complete summary text within the picture height limit. Fixture JPEGs are generated locally at test time. Screenshot data uses eight meals from today and the previous six days, with the Send screen explicitly covering that range. Owner screenshots in both light and dark mode are saved to `test-output/screens/iPhone-13/` and `test-output/screens/iPhone-SE/` (including 390 × 844 iPhone 13 viewport captures); the first summary image is `test-output/summary-1.jpg`. Full-page review captures move the action bar to the end of the document so it does not cover content; viewport captures of every screen show its actual fixed position. Generated test output is ignored by git.

WebKit emulation cannot exercise the real iPhone camera, native share sheet or Home Screen installation. Those need a final check on the phone. HEIC decoding depends on the phone's Safari support. Keep a backup before clearing Safari data or changing devices.
