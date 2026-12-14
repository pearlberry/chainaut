# Chainaut

A chai latte journey: places to try, lattes tried, and how they rated.

Live site: https://pearlberry.github.io/chainaut/

## How it works

- Plain HTML, CSS and JavaScript. No build step. Hosted free on GitHub Pages.
- All data lives in `data/lattes.json`.
- Anyone can read the site. Each save becomes a commit to `data/lattes.json`.
- **Lauren (admin)** signs in via ⚙︎ → "Site owner? Sign in with a GitHub token" with a fine-grained
  GitHub token limited to this repo with **Contents: Read and write**. The token stays in her browser.
- **Friends** sign in via ⚙︎ with their phone number. Only numbers Lauren has added work, and
  no GitHub account is needed.
- Every place and rating records who added it (`addedBy`); older entries count as Lauren's.
- Only Lauren's token sign-in can add or remove friends.

## Managing friends

Sign in with your token, then tap your name (⚙︎) to see **Friends who can edit**.

- **Add:** type their name and phone number, tap **Add friend**, and send them the site link.
  They tap ⚙︎ Sign in and enter their number. It works about a minute later, once the site redeploys.
  Any phone format works: `(612) 555-0100`, `612.555.0100` and `+1 612 555 0100` all match.
- **Change a number:** add the same name again with the new number.
- **Remove:** tap **Remove** next to their name.

How it works: `data/friends.json` keeps each friend's name plus your token encrypted with their phone
number, so the right number unlocks it in their browser. The phone numbers themselves are never saved.
This is deliberately low security: someone who knows a friend's number can sign in as them, and a
removed friend who is still signed in on their device can keep saving until you make a new GitHub
token. If your token expires or you replace it, sign in with the new one and add each friend again.
A token with a long or no expiration avoids that.

## Latte score

`flavor stars (1–4) + flair (+0.5 adds / −0.5 detracts) − 0.5 if too cool or too hot`, so 0 to 4.5.
A place's score is the average across its visits.
