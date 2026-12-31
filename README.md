# indiekit-quickstart

Clone this repo, run `./bootstrap` and `docker compose up`, and you have an
IndieWeb site running the
[Indiekit reference Eleventy theme](https://github.com/getindiekit/indiekit-theme-eleventy)
with [Indiekit](https://getindiekit.com/) behind it, over HTTPS, on any
Docker host.

## Two steps

You need Docker with Docker Compose, Git, and [Node.js](https://nodejs.org) 20 or
later for the setup script.

1. Clone with the theme submodule:

   ```sh
   git clone --recurse-submodules https://github.com/getindiekit/indiekit-quickstart
   cd indiekit-quickstart
   ```

2. Answer a few questions, then start:

   ```sh
   ./bootstrap
   docker compose up -d
   ```

   `bootstrap` asks for your site URL, a password for the admin interface, and
   whether to start with the [demo](#demo) or an empty site. For an empty site it
   also asks who you are, and which look you want (see below). It writes `.env` (filling in `.env.example`, generating the
   signing secret and hashing your password) and `site.json` (filling in
   `site.example.json` with your answers). It never overwrites either without
   `--force`.

   Open `SITE_URL` for your site, and `SITE_URL/posts` to write. To set it up
   without a terminal, set `INDIEKIT_PASSWORD` (and optionally
   `INDIEKIT_SITE_URL` and `INDIEKIT_AUTHOR_NAME`) and run `./bootstrap` from
   a script. Passing `INDIEKIT_PASSWORD` inline on the command line puts it in
   your shell history — export it in the script instead.

   The first time takes a few minutes: Indiekit's image is not public yet, so
   Docker says it may not download it and then builds the same release from its
   source. You have nothing to do for that.

## Choose a look

The theme has three designs. `bootstrap` asks which one you want; to change it
later, edit `site.json`:

```json
"theme": { "look": "front" }
```

Then rebuild the site with `docker compose restart site`.

- `blocks`, the default: solid colour panels and geometric shapes.

  ![Blocks](https://raw.githubusercontent.com/getindiekit/indiekit-theme-eleventy/main/docs/blocks.webp)

- `daybook`: a diary, with white pages and one large number per day.

  ![Daybook](https://raw.githubusercontent.com/getindiekit/indiekit-theme-eleventy/main/docs/daybook.webp)

- `front`: a dark magazine cover, with your newest photo behind your name.

  ![Front page](https://raw.githubusercontent.com/getindiekit/indiekit-theme-eleventy/main/docs/front.webp)

Your own colours, fonts and light or dark scheme go in the same `theme` block.
The [theme reference](https://github.com/getindiekit/indiekit-theme-eleventy/blob/main/docs/reference.md)
lists every setting.

## Add optional plugins

The stack has Indiekit's own plugins only. Others can be added by name:

```sh
./bootstrap --extra podroll
docker compose up -d
```

| Name | Plugin | What you get |
|---|---|---|
| `podroll` | [`@rmdes/indiekit-endpoint-podroll`](https://github.com/rmdes/indiekit-endpoint-podroll) | `/podroll/`: the podcasts you follow and their latest episodes. Give it your feeds at `SITE_URL/podrollapi`. |
| `blogroll` | [`@rmdes/indiekit-endpoint-blogroll`](https://github.com/rmdes/indiekit-endpoint-blogroll) | `/blogroll/`: the blogs you follow and their latest posts. Add them at `SITE_URL/blogrollapi`. |
| `rss` | [`@rmdes/indiekit-endpoint-rss`](https://github.com/rmdes/indiekit-endpoint-rss) | `/news/`: the latest from the feeds you follow. Add them at `SITE_URL/rssapi`. |
| `cv` | [`@rmdes/indiekit-endpoint-cv`](https://github.com/rmdes/indiekit-endpoint-cv) | `/resume/`: your CV, ready to print. Write it at `SITE_URL/cv`. |
| `github` | [`@rmdes/indiekit-endpoint-github`](https://github.com/rmdes/indiekit-endpoint-github) | `/code/`: your projects and latest work. Needs `GITHUB_USERNAME`; `GITHUB_TOKEN` is optional. |
| `funkwhale` | [`@rmdes/indiekit-endpoint-funkwhale`](https://github.com/rmdes/indiekit-endpoint-funkwhale) | `/listening/`: what you played last, and your top albums and artists. Needs `FUNKWHALE_INSTANCE`, `FUNKWHALE_USERNAME` and `FUNKWHALE_TOKEN` ([how to get one](https://github.com/rmdes/indiekit-endpoint-funkwhale#configuration)). |
| `lastfm` | [`@rmdes/indiekit-endpoint-lastfm`](https://github.com/rmdes/indiekit-endpoint-lastfm) | The same page, from Last.fm; with both, it shows both. Needs `LASTFM_USERNAME` and `LASTFM_API_KEY`, and **a paid Last.fm Pro subscription**: without it Last.fm refuses to give your plays. |
| `youtube` | [`@rmdes/indiekit-endpoint-youtube`](https://github.com/rmdes/indiekit-endpoint-youtube) | `/channel/`: your channel and latest videos. Needs `YOUTUBE_API_KEY`, which is free ([how to get one](https://github.com/rmdes/indiekit-endpoint-youtube#configuration)), and `YOUTUBE_CHANNEL_HANDLE`. |
| `conversations` | [`@rmdes/indiekit-endpoint-conversations`](https://github.com/rmdes/indiekit-endpoint-conversations) | `/interactions/`: the replies, likes and reposts you received, from webmentions and from the Mastodon and Bluesky accounts set in `.env`, each once. Under your posts too, with your answers. Hide something or block someone at `SITE_URL/conversations`. For webmentions it brings [`@rmdes/indiekit-endpoint-webmention-io`](https://github.com/rmdes/indiekit-endpoint-webmention-io), which replaces Indiekit's own at `SITE_URL/webmentions` and can block whole domains; it uses the same `WEBMENTION_IO_TOKEN`. |
| `comments` | [`@rmdes/indiekit-endpoint-comments`](https://github.com/rmdes/indiekit-endpoint-comments) | A form under each post, for visitors to sign in with their own website and comment, and for you to reply. Hide or delete comments at `SITE_URL/comments`. Needs `AUTHOR_NAME`, shown next to your replies. |
| `linkedin` | [`@rmdes/indiekit-syndicator-linkedin`](https://github.com/rmdes/indiekit-syndicator-linkedin) | LinkedIn in the post form, next to Mastodon and Bluesky, for your notes and articles. [Make a LinkedIn app](https://github.com/rmdes/indiekit-syndicator-linkedin#connect-to-linkedin) first, which is free, with `SITE_URL/linkedin/callback` as its redirect URL. Needs its `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_AUTHOR_NAME` and `LINKEDIN_AUTHOR_PROFILE_URL`. Then connect your account at `SITE_URL/linkedin`, and again every 60 days: LinkedIn doesn't let this happen by itself. |
| `webmention-sender` | [`@rmdes/indiekit-endpoint-webmention-sender`](https://github.com/rmdes/indiekit-endpoint-webmention-sender) | Tells the sites you link to that you mentioned them, within minutes of publishing. No page; results are at `SITE_URL/webmention-sender`. Posts you published before adding it are left alone. |

On a new site this is the normal setup plus the plugins. On an existing one it
changes only the extras: your password, posts and `site.json` stay as they are.
It asks for what a plugin needs to know, such as your GitHub username, and keeps
the answers in `.env`. In a script, set the variables in the table instead. You can
leave an answer empty and add it to `.env` later: every setting is listed there,
with where to get its value. Until a plugin has something to show, its page on your
site says how to set it up.

Name several with commas; the list you give replaces the one in use, and
`--extra none` removes them all.

`bootstrap` writes your choice to `.env`, with the Compose files to use, so a
plain `docker compose up -d` is enough from then on. If you name the files
yourself with `-f` or `COMPOSE_FILE`, add `compose.extra.yml` as the last one.

With extras on, Indiekit runs from an image built here: the usual one with the
plugins added, at the versions in `extras.json`. If an extra has a page, the site
also rebuilds every 15 minutes, because what a plugin collects changes
without you posting.

## Try another version of Indiekit

To test Indiekit's main branch, a pull request or your own changes, add
`compose.local.yml` when you set up the stack, and say what to build:

```sh
export COMPOSE_FILE=compose.yml:compose.local.yml
export INDIEKIT_SOURCE=https://github.com/getindiekit/indiekit.git#main
./bootstrap
unset COMPOSE_FILE INDIEKIT_SOURCE
docker compose up -d
```

| To build | `INDIEKIT_SOURCE` |
|---|---|
| the main branch, the default | `https://github.com/getindiekit/indiekit.git#main` |
| a pull request | `https://github.com/getindiekit/indiekit.git#refs/pull/1234/head` |
| a branch of a fork | `https://github.com/you/indiekit.git#your-branch` |
| your checkout, such as several pull requests merged | `/path/to/indiekit` |

`bootstrap` keeps both in `.env`. After a change there, or new commits, build again:

```sh
docker compose -f compose.yml -f compose.local.yml build indiekit
docker compose up -d
```

The image is called `indiekit:local`, apart from the release. One you built yourself
under that name is used as it is.

## Post from a client

Indiekit speaks [Micropub](https://micropub.spec.indieweb.org/), so any
Micropub client works, not just the built-in editor. Sign in to a client with
your `SITE_URL` and it will discover the endpoints on its own.

## Update

```sh
git pull --recurse-submodules
docker compose -f compose.yml build
docker compose up -d --build
```

The second line brings Indiekit up to date, the third adds your optional plugins to
it.

## Running on SQLite

Indiekit can store posts and media in a SQLite file instead of MongoDB, so the
stack runs with no database server at all — just Indiekit, the site builder and
Caddy. A default install needs nothing else.

```sh
docker compose -f compose.yml -f compose.sqlite.yml up -d
```

The database is written to `data/indiekit.db` in this directory, which is
bind-mounted so the file belongs to you. `endpoint-microsub` is not supported on
SQLite.

## Where things live

- `content/` is yours: one directory per post type (`articles`, `notes`,
  `photos`, `bookmarks`, `likes`, `replies`, `reposts`, `rsvps`, `events`,
  `jams`, `audio`, `videos`), `pages` for `/about`-style pages, and `media`
  for uploads. Indiekit writes there; the site is built from
  there. Back it up.
- `site/` is the theme (a git submodule). Customise your site through
  `site.json` here, or through the theme's own `_data/site.json` keys — see
  the [theme reference](https://github.com/getindiekit/indiekit-theme-eleventy/blob/main/docs/reference.md)
  for the full list.
- The built site itself lives in a Docker volume, not on disk — it's
  regenerated from `content/` and the theme on every start and after every
  change.

## Local try-out

To run this on your own machine with no domain and no certificate, accept
`bootstrap`'s default site URL — `http://quickstart.localhost` — by pressing
Enter at the first question. It derives `SITE_HOST` from whatever you answer,
so the two can never disagree.

Any name ending in `.localhost` resolves to your machine in browsers and on
most systems, and unlike plain `localhost` it can also be reached from inside
the Indiekit container, which sign-in needs.

If port 80 is already taken, give `bootstrap` a site URL with another port, such
as `http://quickstart.localhost:8088`. It sets `HTTP_PORT` in `.env` to match. If
443 is taken too, change `HTTPS_PORT` there.

## Demo

The demo shows what Indiekit, Eleventy and the IndieWeb can do together, before you
have anything of your own to show. Its posts are about Ada Lovelace, with their
sources, and the people who reply to them are labelled samples.

```sh
./bootstrap --demo
docker compose up -d
```

It has posts of every type, photos, a film, replies, and the page of every optional
plugin with sample data, without installing one. A plugin you do install shows its own data as soon as it has some. Posting works: sign in at
`SITE_URL/posts` and your note appears next to the samples. Only the `theme` part of
`site.json` is read, so you can try each look on them.

When you have seen enough, make it your site:

```sh
./bootstrap --clean
docker compose up -d
```

This removes the samples, which are the files named `content/*/fixture-demo-*`, and
asks who you are if it has not before. Your password, your plugins and the posts you
wrote stay. In a script, set `INDIEKIT_AUTHOR_NAME`.

The samples belong to the demo: it writes them anew at each start, so a change you
make to one is lost.

## Development

### Running the tests

```sh
COMPOSE_FILE=compose.yml:compose.local.yml node test/kit.mjs
```

There is no `package.json` and nothing to install: the checks use Node's
built-ins only.

Some checks start a real container, from `indiekit:local`: see "Try another version
of Indiekit". CI builds it from Indiekit's main branch, and in a job of its own
follows the two steps at the top of this page.

The suite is idempotent: run it twice in a row and `git status` should be
clean both times. If it is not, something wrote into the working tree that
should have used a temporary directory.

### How `bootstrap` is put together

`bootstrap` is the command; `bootstrap.lib.mjs` holds the parts with no
input, output or Docker in them — generating the secret, deriving the host
from the URL, rendering `.env` and `site.json`. That split is what lets the
checks assert them directly, without a terminal or a container. Logic worth
testing belongs in the library; prompts, files and subprocesses belong in the
command.

Every prompt goes through the `ask` and `askList` helpers. They own two things
that are easy to get wrong separately: falling back to the default when there
is no terminal, and turning Ctrl-D into a clean exit rather than a stack
trace. Add a prompt by calling them — a bare `rl.question` reintroduces both
bugs.

### `site.example.json`

The pristine copy of `site.json`, and **the baseline `bootstrap` compares
against** to decide whether you have customised your identity. It is not a
file to edit. If it drifts from the shipped `site.json`, every fresh clone
looks "already edited", `bootstrap` declines to write identity, and the site
publishes with no h-card — silently. Change `site.json` and `site.example.json`
together, or not at all.

## What is loaded

All of native Indiekit that works with a file store and the Eleventy preset:
every post type (article, note, photo, bookmark, like, reply, repost, RSVP,
event, jam, audio, video, page), every default endpoint, plus Microsub and
webmention.io. The three syndicators (Bluesky, Mastodon, Internet Archive)
switch on when their credentials are set in `.env`; see `.env.example`.
Plugins that are not Indiekit's own are left to you: see "Add optional plugins".
`INDIEKIT_LOCALE=en` there pins the admin interface's language; empty, it
follows your browser.

## Pages and the menu

The site comes with an About page, made from the `author` details in
`site.json`, and a Now page, made from your recent posts. Both are in the menu.
Create a page in Indiekit with the slug `about` or `now` and yours replaces it.

Indiekit's *page* post type makes any other page, such as `/uses`: create one
from the editor and it is served at `/<slug>/`. To choose the pages in the menu,
name their paths in `site.json`, in the order you want:

```json
"navigation": ["/about/", "/uses/"]
```

The menu then has exactly those pages. The site rebuilds on its own after you
save. A path that is not a page fails that build with a message naming it, so
the menu can never hold a dead link; the build log also names any page you wrote
that is not in the menu.

Every page you have created is listed at `SITE_URL/pages/`, in the menu or
not, and the Collections page links there with the count.

## Images

The stack runs four images. Two are stock, two are Indiekit's:

| Image | Size |
|---|---|
| `ghcr.io/getindiekit/indiekit:beta` | 458 MB when built here; not yet public |
| `site` (built from `site.Dockerfile`) | 488 MB, of which the `node:24-alpine` base is 234MB and the theme's dependencies 175 MB |
| `mongo:8` | stock image |
| `caddy:2-alpine` | stock image |
