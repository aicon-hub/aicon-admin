# AiCoN Admin

Phone-first admin dashboard for [aicon-hub.github.io](https://aicon-hub.github.io). Compose a post, preview it with the real site styles, and publish it to the website repo in one commit. Icons and other images can be pushed to the repo too.

## What it does

- **New post** - form tuned to every AiCoN post type (AI tool, Android app, PC/Linux tool, scholarship, govt service, digital safety, learning, offer, event, news). It builds the article HTML in the current site template, adds the card on top of `posts/index.html`, and commits any icon/logo you attach. Deadlines become `data-deadlines` on the card so they show in the site's Closing soon row.
- **Preview** - renders the article with the live site CSS before anything is committed.
- **Publish** - one atomic commit through the GitHub API (article + posts/index.html + image + both posters). The repo's existing Pages build then refreshes the home page, search and sitemap. After publishing it gives you the WhatsApp caption and Telegram text to copy, plus an optional one-tap **Send to Telegram** button (dispatches the repo's existing `telegram.yml` workflow, so the bot token stays in GitHub secrets).
- **Checks before anything is committed** - the same rules the publishing scripts apply:
  - **Duplicate check** (port of `scripts/check_duplicate.py`): same file name, same title, title word overlap of 0.6 or more, or an official page already cited by a live post (GitHub code search over `posts/`, ignoring the house links). A match stops the publish and shows what it found; an explicit tick publishes anyway.
  - **No en dash or em dash** anywhere in the post. The site's publishing check rejects both, so the dashboard stops and names the field.
  - **Required**: an official link (the sources line), and an official image as PNG, JPG or WebP (the share preview and both posters are made from it).
  - **Government posts**: ask once, then require the Malayalam heading and text, add the language toggle, and add the line "Explainer by AiCoN - not a government publication".
  - **Tested by AiCoN**: the tick needs a one-line note of what was tested, and that note is what the article publishes.
- **Quick facts** - three are required to publish and at least one has to carry a number, because both posters are built from them and a poster of title, image and disclaimer only is not a poster. Preview does not ask for them, so the article can be read back before the facts are typed.
- **Posters** - every publish draws a 1080x1080 and a 1080x1920 poster from the official image, the title, the three quick facts and the disclaimer, and commits them to `assets/<slug>/`.
- **Assets** - push icons, logos and posters into any folder of the site repo.
- **Posts** - the newest guides as readers see them.

## Setup (one time)

The dashboard talks to GitHub with a fine-grained personal access token that you create on the `aicon-hub` account:

1. github.com > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token.
2. Name `aicon-admin`, no expiration. The dashboard token does not expire.
3. Repository access: only `aicon-hub/aicon-hub.github.io`. Nothing else.
4. Repository permissions: **Contents: Read and write** is required; it publishes the article, the card, the image and the posters. **Actions: Read and write** is optional and only needed for the one-tap **Send to Telegram** button, which starts the site's Telegram workflow. Leave every other permission at No access.
5. Paste the token in the dashboard's Setup tab.

The token is stored only in the browser's localStorage on your own device. It is never committed, never logged, and only ever sent to api.github.com.

## Safety

- **Never publish a test post to main.** The dashboard writes straight to the live site, so a sample or test post goes on a branch or a local copy of the site, never on `main`.
- Every publish reads `main` immediately before writing and bases its commit on that exact commit, and the update is never forced. If `main` moved while a publish was being prepared, GitHub rejects it and nothing lands, so a publish cannot reinstate a post that was deleted in the meantime.

- This repo contains no secrets. Never commit a token.
- Publishing overwrites nothing silently: if the slug already exists, the dashboard asks before replacing the post, and a revision replaces the post's card on `posts/index.html` instead of adding a second one.
- The image push asks before replacing a file that is already in the repo.
- Every publish is a normal git commit, so anything can be reverted from the repo history.

## Stack

Plain HTML/CSS/JS, no build step, no third-party scripts (only Google Fonts, same as the site). Hosted on GitHub Pages from this repo.
