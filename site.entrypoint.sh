#!/bin/sh
# Full build on start and after every change under content/. Full builds, not
# --watch: the theme indexes search once per watch process, and a full build
# per change keeps search current after every post.
set -eu
: "${SITE_URL:?SITE_URL is required}"
# EXTRAS (compose.extra.yml): the optional plugins that have a page, which the theme builds.
extras=${EXTRAS:+$(printf ',"extras":["%s"]' "$(echo "$EXTRAS" | sed 's/,/","/g')")}
printf '{"url":"%s","indiekit":"%s"%s}\n' "$SITE_URL" "$SITE_URL" "${extras:-}" > /tmp/site.url.json
export SITE_FIXTURE="/config/site.json,/tmp/site.url.json"

# DEMO=1: a showcase anyone can boot. The theme's demo posts are put into the
# store from the copy the image keeps, in place of any from an earlier version.
# The build uses the theme's demo identity, webmentions and plugin data instead
# of site.json, of which only the look and its settings are kept, and has the page
# of every optional plugin, installed or not. An installed plugin that has data of
# its own shows that.
if [ "${DEMO:-0}" = "1" ]; then
	rm -f /site/content/*/fixture-demo-*
	for d in articles bookmarks likes notes photos replies pages audio events jams reposts rsvps videos; do
		for f in "/site/.demo/$d"/fixture-demo-*; do
			[ -e "$f" ] || continue
			cp -a "$f" "/site/content/$d/"
		done
	done
	export THEME_SAMPLE_POSTS=demo
	# The demo's webmentions are for posts at the theme's own dev address.
	sed "s|http://localhost:8080|$SITE_URL|g" /site/demo/webmentions.json > /tmp/webmentions.json
	export WEBMENTIONS_FIXTURE=/tmp/webmentions.json
	export EXTRAS_FIXTURE=/site/demo/extras
	# Last, so its extras win: the demo's, and the comment form when it is installed.
	node -p 'const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
		JSON.stringify({ theme: read("/config/site.json").theme, extras: [...read("/site/demo/site.json").extras, ...(process.env.EXTRAS ?? "").split(",").filter((name) => name === "comments")] })' > /tmp/site.demo.json
	export SITE_FIXTURE="/site/demo/site.json,/tmp/site.url.json,/tmp/site.demo.json"
	echo "site: demo mode, demo posts put into content/"
fi

# Built into a staging directory inside the output volume, then swapped in
# with one delete and one move, so the page of a deleted post (or of a demo
# sample after DEMO=0) does not linger: Eleventy never removes output files
# it no longer writes. The swap is a few milliseconds on the same filesystem.
OUT=/site/_site
build() {
	rm -rf "$OUT/.next"
	npx @11ty/eleventy --quiet --output="$OUT/.next" || return 1
	find "$OUT" -mindepth 1 -maxdepth 1 ! -name .next -exec rm -rf {} +
	for f in "$OUT/.next"/* "$OUT/.next"/.[!.]*; do
		[ -e "$f" ] && mv "$f" "$OUT/"
	done
	rmdir "$OUT/.next"
	echo "site: built $(date -u +%FT%TZ)"
}

# The stack starts all at once, and the pages of the extras need Indiekit. Without
# this they would say for 15 minutes that it did not answer. After a minute, build
# anyway: the posts do not need it.
# The demo has sample data to fall back on, and only asks INDIEKIT_DATA_URL.
if [ -n "${EXTRAS:-}" ] && { [ "${DEMO:-0}" != "1" ] || [ -n "${INDIEKIT_DATA_URL:-}" ]; }; then
	tries=0
	until wget -q -T 2 -O /dev/null "${INDIEKIT_DATA_URL:-$SITE_URL}/session/login" || [ "$tries" -ge 60 ]; do
		tries=$((tries + 1))
		sleep 1
	done
fi

# The first build must succeed: a broken site should fail loudly at start.
build

# Waits for a change under content/. With extras the wait also ends after 15
# minutes (status 2): what they show changes without a post being written.
wait_for_change() {
	inotifywait -q -r -t "$([ -n "${EXTRAS:-}" ] && echo 900 || echo 0)" -e close_write,create,delete,move,moved_to /site/content >/dev/null 2>&1 || [ $? -eq 2 ]
}

# Every later change triggers a build. A change that lands while a build is
# running is not seen by inotifywait (it is not watching then), so after each
# build the tree is compared with the build's start time and rebuilt until
# nothing newer remains.
while wait_for_change; do
	sleep 2
	touch /tmp/build-start
	build || echo "site: build failed, keeping the previous output"
	while [ -n "$(find /site/content -newer /tmp/build-start -print -quit 2>/dev/null)" ]; do
		touch /tmp/build-start
		sleep 1
		build || echo "site: build failed, keeping the previous output"
	done
done
