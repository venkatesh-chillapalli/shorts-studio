# Shorts Studio (web app)

The browser front end for an automated short-video pipeline: manage several YouTube Shorts /
Instagram Reels / Facebook Reels accounts, edit their settings, see every video, copy ready-to-paste
titles and captions, tick what you've posted, and start new cloud runs.

**This repository contains only the web page.** It holds no videos, settings, keys or personal data.
All of that lives in your own private "videos repository" and is read and written straight from your
browser through the GitHub API.

## How it works
- The site is plain HTML, CSS and JavaScript served by GitHub Pages. There is no server of its own.
- You connect it once per device with a **fine-grained GitHub token** that can access only your
  videos repository (Contents: read and write, Actions: read and write). The token is kept in your
  browser's storage and is sent only to `api.github.com`.
- Settings are saved as commits in your videos repository (using your GitHub noreply address);
  the daily cloud run picks them up.
- **▶ Watch** plays a small 480p preview copy that each run saves to the branch `previews/<account>`
  of your videos repository (kept for 30 days by default). Release files can't be streamed into a
  web page, but branch files can be read through the API with your token.
- Full-quality downloads come straight from your repository's releases, so be signed in to
  github.com in the same browser.

## Connecting
1. Open the site and click **Open GitHub's token page** (name, expiry and permissions are pre-filled).
2. Repository access: **Only select repositories** → your videos repository.
3. Generate the token, paste it into the app with your repository name (`owner/name`), and connect.
4. On a shared computer, untick **Remember on this device**. Use **Sign out** to forget the token.

## Security notes
- A strict Content Security Policy allows scripts only from this site and network calls only to
  `api.github.com`; all text from the repository is HTML-escaped before display.
- The app refuses to run inside another site's frame.
- Anyone holding your token could change your videos repository, so keep it private, give it an
  expiry, and revoke it at https://github.com/settings/personal-access-tokens if a device is lost.
- Everything on `<user>.github.io` shares one browser storage area, so don't publish other GitHub
  Pages sites with third-party scripts under the same account.

## Files
| File | Purpose |
|---|---|
| `index.html`, `app.css`, `app.js` | The interface |
| `data.js` | GitHub API access, settings validation (mirrors the pipeline's rules) |
| `vendor/js-yaml.min.js` | [js-yaml](https://github.com/nodeca/js-yaml) 4.1.0 (MIT) for reading/writing settings files |
| `voices.json`, `samples/` | Pre-recorded "Hear sample" clips for the free neural voices |
| `tools/build_voice_samples.py` | Re-records the samples (`pip install edge-tts`, then run it) |
