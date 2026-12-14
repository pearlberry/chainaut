# Chainaut

A chai latte journey: places to try, lattes tried, and how they rated.

Live site: https://pearlberry.github.io/chainaut/

## How it works

- Plain HTML, CSS and JavaScript. No build step. Hosted free on GitHub Pages.
- All data lives in `data/lattes.json`.
- Anyone can read the site. Each save becomes a commit to `data/lattes.json`.
- **Lauren (admin)** signs in via ⚙︎ → "Site owner? Sign in with a GitHub token" with a fine-grained
  GitHub token limited to this repo with **Contents: Read and write**. The token stays in her browser.
- **Friends** sign in via ⚙︎ with a name and password Lauren hands out. No GitHub account needed.
- Every place and rating records who added it (`addedBy`); older entries count as Lauren's.
- Only Lauren's token sign-in can add or remove friends.

## Managing friends

Sign in with your token, then tap your name (⚙︎) to see **Friends who can edit**.

- **Add:** type their name, keep the suggested password (or type your own), tap **Add friend**, and send
  them the site link, their name and the password. It works about a minute later, once the site redeploys.
- **New password:** add the same name again.
- **Remove:** tap **Remove** next to their name.

How it works: `data/friends.json` keeps each friend's name plus your token encrypted with their password,
so the right name + password unlocks it in their browser. Nothing personal is stored, and passwords ignore
capitals. This is deliberately low security: a removed friend who is still signed in on their device can
keep saving until you make a new GitHub token. If your token expires or you replace it, sign in with the
new one and add each friend again. A token with a long or no expiration avoids that.

## Latte score

`flavor stars (1–4) + flair (+0.5 adds / −0.5 detracts) − 0.5 if too cool or too hot`, so 0 to 4.5.
A place's score is the average across its visits.
