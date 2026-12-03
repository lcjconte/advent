# advent
Minimalist digital advent calendar: one Cloudflare Worker and one R2 bucket.

- Door `n` opens on 1–24 December (`YEAR` in `wrangler.toml`), by the date where the viewer is. The browser reports its time zone in a `tz` cookie; until it does, Cloudflare's IP-based guess is used. The date is checked on the server, so nobody can open a door before its date has started somewhere on Earth.
- Content lives in R2 as `doors/<n>.txt` and `doors/<n>.img` (a JPEG or PNG; its type is stored with it). Both are optional. Uploads show up immediately, with no redeploy.
- Access needs a shared secret. `/?k=SECRET` sets an HttpOnly cookie, valid 60 days, and redirects to `/`.
- The grid is 5 × 5: doors in red, green and cream, with door 24 gold and twice as wide. Door pages link to the previous and next open doors.
- Doors that are available but not yet opened wobble; locked doors are dimmed, and opened doors show as empty frames. Each browser keeps its own record in an `opened` cookie (a bitmask of door numbers), set when a door with content is viewed. Reduce motion turns the wobble off.
- Headings use Mountains of Christmas (bold, Latin subset, Apache 2.0) and door numbers use Fredoka (bold, digits 0–9 only, OFL). Both fonts and their licences are in `src/fonts/`; they are bundled into the Worker and served from `/fonts/`, so no request goes to Google.
- Snow falls on the door grid and builds up into a bank at the bottom of the screen. Door pages have no snow.

## Setup (once)

Personal settings stay out of the repo, in the gitignored `local/` folder:

- `local/config.env` holds the hostname. Its zone must be on the same Cloudflare account.
- `local/secret.txt` holds the shared secret. Wrangler stores it as the Worker secret `SECRET`.

```sh
npm i
npx wrangler login
npx wrangler r2 bucket create advent
mkdir -p local && echo "ADVENT_DOMAIN=advent.example.com" > local/config.env
openssl rand -hex 16 > local/secret.txt
npx wrangler secret put SECRET < local/secret.txt
npm run deploy    # deploys to $ADVENT_DOMAIN; creates the DNS record and certificate
```

Share `https://<ADVENT_DOMAIN>/?k=<contents of local/secret.txt>`.

## Adding doors

Put the files in `local/doors/` (gitignored): `1.txt`, `1.jpg` / `1.jpeg` / `1.png`, … `24.*`.
Resize photos to about 1600px first, since most people open the calendar on a phone. Then run:

```sh
npm run sync -- --dry-run   # show what would change
npm run sync                # upload new or changed files, delete doors removed locally
```

Wrangler can't list a bucket, so the tool records what it uploaded in `local/doors/.r2-sync-remote.json`.
If the bucket was changed by other means, run `npm run sync -- --force` to upload everything again.
`npm run sync:local` does the same for the local `wrangler dev` bucket.

### Previewing before you push

```sh
npm run preview              # all 24 doors open
npm run preview -- --day 5   # the calendar as it will look on 5 December
```

This syncs `local/doors` to the local dev bucket, starts `wrangler dev` and opens the browser.
The live bucket isn't touched. Stop it with Ctrl+C. For a phone-sized view, use your browser's responsive design mode.

## Snow

The animation is the `SNOW` constant in `src/index.js`: a canvas and a short script, with no dependencies.
Taps go through it to the doors, and it doesn't run if the visitor has turned on reduce motion.
The bank starts empty on every page load.

To adjust it, change the constants at the top of the script:

| Constant | Effect |
|---|---|
| `CAP`, `FRAC` | Maximum height of the bank: `CAP` px or `FRAC` of the screen height, whichever is lower |
| `GAIN` | How fast the bank builds up |
| `WIDTH` | Width of the mound each flake leaves; higher gives a smoother bank |

The number of flakes is set in `size()`: one per 9000 px² of screen, at most 120.

## If the link leaks

Run `openssl rand -hex 16 > local/secret.txt && npx wrangler secret put SECRET < local/secret.txt`. Old cookies stop working straight away. Send everyone the new link.

## Local testing

`.dev.vars` (gitignored) holds the local secret and a forced day:

```
SECRET=test
FORCE_DAY=24
```

```sh
npm run sync:local
npm run dev    # then open http://localhost:8787/?k=test
```

`wrangler dev` uses a local R2 store, so it never touches live content.
