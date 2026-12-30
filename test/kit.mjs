import { strict as assert } from "node:assert";
import { readFileSync, existsSync, statSync, writeFileSync, unlinkSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

let failed = 0;
const check = (name, fn) => { try { fn(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "-", e.message); } };

// A clean checkout in its own directory: running bootstrap in the repo root
// itself would write a real .env there, breaking a second run of the suite
// and leaving a bcrypt credential in the working tree.
/**
 * A clone of the tracked files as they are **right now**, not as they were at
 * the last commit. `git archive HEAD` would give the latter, which quietly
 * makes these checks untestable: a change to bootstrap cannot fail before it
 * is committed, so nothing it breaks can be caught before it is pushed.
 * @returns {string} Path to a temporary directory, the caller's to remove
 */
const freshClone = () => {
  const dir = mkdtempSync(join(tmpdir(), "indiekit-quickstart-"));
  const tracked = execFileSync("git", ["ls-files", "-z"], { maxBuffer: 64 * 1024 * 1024 });
  const archive = execFileSync("tar", ["-c", "--null", "-T", "-"], {
    input: tracked,
    maxBuffer: 512 * 1024 * 1024,
  });
  execFileSync("tar", ["-x", "-C", dir], { input: archive, maxBuffer: 512 * 1024 * 1024 });
  return dir;
};

// Checks that run Compose here rather than in a clone share the clones' project
// too, or each checkout this suite runs in would leave a network of its own.
process.env.COMPOSE_PROJECT_NAME = "indiekit-quickstart-kit-test";

// Only what bootstrap actually needs, not the whole ambient environment —
// a stray SITE_HOST or SECRET already exported in the shell could mask a
// regression that a full ...process.env would hide.
//
// COMPOSE_PROJECT_NAME: each freshClone() is a uniquely-named tmpdir, and
// `docker compose run` derives its project (and the network it creates for
// it) from the working directory's name by default. Left unset, every
// bootstrap invocation in this suite would create and leak its own network
// (docker compose run --rm removes the container, not the network) until
// Docker's address pool is exhausted. Pin one project name so they all
// reuse the same network instead.
const minimalEnv = (extra) => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  COMPOSE_PROJECT_NAME: "indiekit-quickstart-kit-test",
  ...extra,
});

check("indiekit.config.js is the theme's, byte for byte", () => {
  assert.equal(readFileSync("indiekit.config.js", "utf8"), readFileSync("site/indiekit.config.js", "utf8"));
});

check("site.json holds identity only; url and indiekit come from SITE_URL", () => {
  const site = JSON.parse(readFileSync("site.json", "utf8"));
  assert.ok(site.name && site.description && site.timezone, "name, description, timezone required");
  assert.ok(!("url" in site) && !("indiekit" in site), "url/indiekit must not be in site.json");
});

check(".env.example names every variable compose.yml reads", () => {
  const compose = readFileSync("compose.yml", "utf8");
  const vars = [...compose.matchAll(/\$\{([A-Z_]+)/g)].map((m) => m[1]);
  const example = readFileSync(".env.example", "utf8");
  for (const v of new Set(vars)) assert.match(example, new RegExp(`^${v}=`, "m"), `${v} missing from .env.example`);
});

check("compose config resolves with the example env", () => {
  const env = Object.fromEntries(readFileSync(".env.example", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  const out = execFileSync("docker", ["compose", "--env-file", "/dev/null", "-f", "compose.yml", "config"], { env: { ...process.env, ...env, SECRET: "x" }, stdio: "pipe" }).toString();
  for (const svc of ["indiekit:", "mongo:", "site:", "caddy:"]) assert.ok(out.includes(svc), `${svc} missing`);
  assert.equal((out.match(/user: "?1000:1000/g) || []).length, 2, "both writing containers (indiekit, site) must run as UID_GID");
  // The theme's content/ is its Eleventy source as well as the store, so the
  // site container must mount the store one post directory at a time, never
  // the whole directory (that would hide the theme's templates).
  for (const dir of ["articles", "bookmarks", "likes", "notes", "photos", "replies", "pages", "audio", "events", "jams", "reposts", "rsvps", "videos", "media"]) {
    assert.ok(out.includes(`target: /site/content/${dir}`), `site does not mount ./content/${dir}`);
    assert.ok(existsSync(`content/${dir}/.gitkeep`), `content/${dir}/.gitkeep missing: the bind mount would be created root-owned`);
  }
  assert.ok(!/target: \/site\/content\n/.test(out), "site mounts the whole content/ directory over the theme's source");
});

check("Caddyfile serves uploads before proxying the media endpoint, and covers Indiekit's paths", () => {
  const caddy = readFileSync("Caddyfile", "utf8");
  assert.ok(caddy.indexOf("handle @upload") < caddy.indexOf("handle @site_media") && caddy.indexOf("handle @site_media") < caddy.indexOf("reverse_proxy indiekit:3000"), "uploads, then the built site's media, must come before the proxy");
  for (const p of ["/micropub*", "/auth*", "/media*", "/files*", "/image*", "/posts*", "/share*", "/syndicate*", "/webmentions*", "/microsub*", "/session*", "/status*", "/assets*", "/id", "/plugins*", "/app.webmanifest", "/serviceworker.js", "/offline", "/.well-known/oauth-authorization-server"]) {
    assert.ok(caddy.includes(p), `Caddyfile does not route ${p}`);
  }
});

check("Caddyfile makes browsers revalidate the site, so an edited post shows at once", () => {
  const caddy = readFileSync("Caddyfile", "utf8");
  assert.match(caddy.slice(caddy.indexOf("# The site.")), /handle \{[^}]*header Cache-Control no-cache/);
});

check("Caddyfile validates", () => {
  execFileSync("docker", ["run", "--rm", "-v", `${process.cwd()}/Caddyfile:/etc/caddy/Caddyfile:ro`, "-e", "SITE_URL=http://localhost", "caddy:2-alpine", "caddy", "validate", "--config", "/etc/caddy/Caddyfile"], { stdio: "pipe" });
});

check("the README's two steps name only files that exist", () => {
  const readme = readFileSync("README.md", "utf8");
  for (const f of ["site.json", ".env.example", "compose.local.yml"]) assert.ok(readme.includes(f) && existsSync(f), `${f} named and present`);
});

import { generateSecret, deriveSiteHost, LOOKS, renderEnv, renderSiteJson } from "../bootstrap.lib.mjs";
import * as theme from "../site/_11ty/looks.js";

check("bootstrap offers every look the theme has, its default first", () => {
  assert.deepEqual([...LOOKS].sort(), Object.keys(theme.LOOKS).sort());
  assert.equal(LOOKS[0], theme.DEFAULT_LOOK);
});

check("generateSecret returns 64 hex characters, different every time", () => {
  const a = generateSecret();
  const b = generateSecret();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b, "two runs produced the same secret");
});

check("deriveSiteHost takes the host from the URL", () => {
  assert.equal(deriveSiteHost("https://example.com"), "example.com");
  assert.equal(deriveSiteHost("http://quickstart.localhost"), "quickstart.localhost");
  // port is dropped because extra_hosts in compose.yml needs a bare hostname
  assert.equal(deriveSiteHost("https://example.com:8443/path"), "example.com");
  assert.throws(() => deriveSiteHost("not a url"));
});

check("renderEnv fills every key and leaves the comments", () => {
  const template = readFileSync(".env.example", "utf8");
  const out = renderEnv(template, {
    SITE_URL: "https://example.com",
    SITE_HOST: "example.com",
    SECRET: "a".repeat(64),
    PASSWORD_SECRET: "$2b$10$hash",
    UID_GID: "1000:1000",
  });
  assert.match(out, /^SITE_URL=https:\/\/example\.com$/m);
  assert.match(out, /^SITE_HOST=example\.com$/m);
  assert.match(out, /^SECRET=a{64}$/m);
  assert.match(out, /^PASSWORD_SECRET=\$2b\$10\$hash$/m);
  assert.match(out, /^UID_GID=1000:1000$/m);
  assert.ok(out.includes("# The one address everything is served from"), "comments were dropped");
  // Keys bootstrap fills must be filled; keys that are empty in the template
  // and not bootstrap's to fill (the optional credentials) may stay empty.
  const values = ["SITE_URL", "SITE_HOST", "SECRET", "PASSWORD_SECRET", "UID_GID"];
  const emptyBefore = new Set([...template.matchAll(/^([A-Z_]+)=$/gm)].map((m) => m[1]));
  const leftEmpty = [...out.matchAll(/^([A-Z_]+)=$/gm)].map((m) => m[1]).filter((k) => values.includes(k) || !emptyBefore.has(k));
  assert.deepEqual(leftEmpty, [], "a key bootstrap fills was left empty");
});

check("renderEnv writes values containing $ literally", () => {
  // String.replace treats $&, $$, $` and $' specially in a string
  // replacement. A replacer function does not.
  const out = renderEnv("SECRET=\nSITE_URL=\n", { SECRET: "abc$&def", SITE_URL: "a$`b$'c$$d" });
  assert.match(out, /^SECRET=abc\$&def$/m);
  assert.match(out, /^SITE_URL=a\$`b\$'c\$\$d$/m);
});

check("renderSiteJson writes identity, with rel=me as an array", () => {
  const template = readFileSync("site.json", "utf8");
  const out = renderSiteJson(template, {
    name: "My Site",
    description: "Hello",
    timezone: "Europe/Brussels",
    look: "daybook",
    authorName: "Ada",
    authorUrl: "https://example.com",
    authorNote: "",
    authorMe: ["https://github.com/ada", "https://fosstodon.org/@ada"],
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.name, "My Site");
  assert.equal(parsed.timezone, "Europe/Brussels");
  assert.deepEqual(parsed.theme, { look: "daybook" });
  assert.equal(parsed.author.name, "Ada");
  assert.equal(parsed.author.url, "https://example.com");
  assert.deepEqual(parsed.author.me, ["https://github.com/ada", "https://fosstodon.org/@ada"]);
});

check("bootstrap is executable and refuses to clobber an existing .env", () => {
  assert.ok(statSync("bootstrap").mode & 0o111, "bootstrap is not executable");

  const hadEnv = existsSync(".env");
  const saved = hadEnv ? readFileSync(".env", "utf8") : undefined;
  if (!hadEnv) writeFileSync(".env", "SECRET=existing\n");

  let exitCode = 0;
  try {
    execFileSync("./bootstrap", { stdio: "pipe", env: { ...process.env, INDIEKIT_PASSWORD: "abcdefgh" } });
  } catch (error) {
    exitCode = error.status;
  }

  assert.notEqual(exitCode, 0, "bootstrap overwrote an existing .env");
  if (!hadEnv) unlinkSync(".env"); else writeFileSync(".env", saved);
});

check("the hash bootstrap writes verifies against the password", () => {
  // End to end: a hash of the right shape that the image cannot verify would
  // strand a newcomer at the sign-in screen with nothing to debug. Both steps
  // go through the image's own endpoint-auth, whichever format it uses.
  // compose.yml interpolates ${SITE_HOST} etc. to parse at all, even for
  // --no-deps on an unrelated service — supply them explicitly so this check
  // does not depend on a .env file already sitting in this working tree.
  const composeEnv = Object.fromEntries(readFileSync(".env.example", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  const password = "correct horse battery";
  // Password goes on stdin, not argv — /proc/<pid>/cmdline is world-readable.
  const hash = execFileSync(
    "docker",
    ["compose", "run", "--rm", "--no-deps", "-T", "--entrypoint", "node", "indiekit",
     "-e", `let d = "";
process.stdin.on("data", (c) => (d += c));
process.stdin.on("end", () =>
  import("@indiekit/endpoint-auth/lib/password.js")
    .then((m) => m.createPasswordHash(d))
    .then((h) => process.stdout.write(h)),
);`],
    { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], input: password, env: { ...process.env, ...composeEnv } },
  ).trim();

  assert.match(hash, /^(\$2[aby]\$|argon2id:)/, "not a bcrypt or argon2id hash");

  // The hash is not the secret being protected, so it may stay in argv;
  // "--" keeps it from being parsed as a node flag.
  const ok = execFileSync(
    "docker",
    ["compose", "run", "--rm", "--no-deps", "-T", "--entrypoint", "node", "indiekit",
     "-e", `let d = "";
process.stdin.on("data", (c) => (d += c));
process.stdin.on("end", () =>
  import("@indiekit/endpoint-auth/lib/password.js")
    .then((m) => ((process.env.PASSWORD_SECRET = process.argv[1]), m.verifyPassword(d)))
    .then((r) => process.stdout.write(String(r))),
);`,
     "--", hash],
    { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], input: password, env: { ...process.env, ...composeEnv } },
  ).trim();

  assert.equal(ok, "true", "the hash does not verify against its own password");
});

check("bootstrap leaves an edited site.json alone", () => {
  const dir = freshClone();
  try {
    writeFileSync(join(dir, "site.json"), JSON.stringify({ name: "Edited by hand" }, undefined, 2));

    let output = "";
    try {
      output = execFileSync("./bootstrap", {
        cwd: dir,
        encoding: "utf8",
        stdio: "pipe",
        input: "",
        env: minimalEnv({ INDIEKIT_PASSWORD: "abcdefgh", COMPOSE_FILE: "compose.yml:compose.local.yml" }),
      });
    } catch (error) {
      output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    }

    const after = JSON.parse(readFileSync(join(dir, "site.json"), "utf8"));
    assert.equal(after.name, "Edited by hand", "bootstrap overwrote an edited site.json");
    assert.match(output, /site\.json/, "bootstrap did not say it was leaving site.json alone");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("bootstrap succeeds on a fresh clone, with no .env yet to supply compose.yml's interpolated variables", () => {
  // A stale .env sitting in this working tree would make compose.yml parse
  // fine and hide the exact bug this check exists to catch: SITE_HOST (and
  // friends) are unset until bootstrap writes .env, and compose.yml needs
  // them just to parse the file, even for --no-deps on an unrelated service.
  const dir = freshClone();
  try {
    assert.ok(!existsSync(join(dir, ".env")), "fresh clone must not already have a .env");

    let output;
    try {
      output = execFileSync("./bootstrap", {
        cwd: dir,
        encoding: "utf8",
        stdio: "pipe",
        input: "",
        env: minimalEnv({ INDIEKIT_PASSWORD: "abcdefgh", COMPOSE_FILE: "compose.yml:compose.local.yml" }),
      });
    } catch (error) {
      throw new Error(`bootstrap failed on a fresh clone:\n${error.stdout ?? ""}${error.stderr ?? ""}`);
    }

    assert.match(output, /Wrote \.env/);
    const env = readFileSync(join(dir, ".env"), "utf8");
    // Escaped, not raw: Compose eats a single `$`. The container-level check
  // below proves the value survives; this one proves it is written escaped.
  assert.match(env, /^PASSWORD_SECRET=(\$\$2b\$\$|argon2id:)/m, "PASSWORD_SECRET is neither an escaped bcrypt hash nor an argon2id value");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("unattended run with no author name warns to stderr but still succeeds", () => {
  // This is exactly the outcome that puts site.json in scope at all: without
  // a name, the h-card, rel=author and the author meta tag are all empty,
  // and a newcomer following the README's unattended path would never know.
  const dir = freshClone();
  try {
    const result = spawnSync("./bootstrap", [], {
      cwd: dir,
      encoding: "utf8",
      input: "",
      env: minimalEnv({ INDIEKIT_PASSWORD: "abcdefgh", COMPOSE_FILE: "compose.yml:compose.local.yml" }),
    });

    assert.equal(result.status, 0, `bootstrap failed unattended:\n${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /no author name set/i, "missing the no-identity warning");

    const site = JSON.parse(readFileSync(join(dir, "site.json"), "utf8"));
    assert.equal(site.author.name, "", "author.name should be empty with no override");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("INDIEKIT_AUTHOR_NAME and INDIEKIT_SITE_URL override the unattended identity, no warning", () => {
  const dir = freshClone();
  try {
    const result = spawnSync("./bootstrap", [], {
      cwd: dir,
      encoding: "utf8",
      input: "",
      env: minimalEnv({
        INDIEKIT_PASSWORD: "abcdefgh",
        INDIEKIT_AUTHOR_NAME: "Ada Lovelace",
        INDIEKIT_SITE_URL: "http://example.localhost",
        COMPOSE_FILE: "compose.yml:compose.local.yml",
      }),
    });

    assert.equal(result.status, 0, `bootstrap failed unattended:\n${result.stdout}${result.stderr}`);
    assert.doesNotMatch(result.stderr, /no author name set/i, "warned despite INDIEKIT_AUTHOR_NAME");

    const site = JSON.parse(readFileSync(join(dir, "site.json"), "utf8"));
    assert.equal(site.author.name, "Ada Lovelace");

    const env = readFileSync(join(dir, ".env"), "utf8");
    assert.match(env, /^SITE_URL=http:\/\/example\.localhost$/m);
    assert.match(env, /^SITE_HOST=example\.localhost$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("Ctrl-D after the first prompt is handled the same way everywhere: no stack trace, ever", () => {
  // rl.question() rejects the *pending* question with AbortError on Ctrl-D,
  // and also closes rl — every later rl.question() then rejects with
  // ERR_USE_AFTER_CLOSE. That only shows up on a real TTY (a piped stdin
  // never reaches rawQuestion at all, see minimalEnv's neighbours above), so
  // this drives bootstrap over a pty. 'url' proves the first prompt's EOF
  // does not break the next one; 'name' and 'note' are prompts *after* the
  // first, which is the case no other check exercises.
  const crashMarkers = /ERR_USE_AFTER_CLOSE|at \[kQuestion\]|Node\.js v\d/;

  for (const breakAt of ["url", "name", "note"]) {
    const dir = freshClone();
    try {
      const driver = spawnSync("python3", [join(process.cwd(), "test", "pty-eof.py"), dir, breakAt], {
        encoding: "utf8",
        env: minimalEnv({ COMPOSE_FILE: "compose.yml:compose.local.yml" }),
      });
      assert.equal(driver.status, 0, `pty-eof.py driver failed for '${breakAt}':\n${driver.stdout}${driver.stderr}`);

      const { status, output } = JSON.parse(driver.stdout);
      assert.doesNotMatch(output, crashMarkers, `EOF at '${breakAt}' printed a stack trace:\n${output}`);
      assert.notEqual(status, null, `bootstrap never exited after EOF at '${breakAt}'`);
      if (breakAt === "note") {
        assert.equal(JSON.parse(readFileSync(join(dir, "site.json"), "utf8")).theme.look, "daybook", "the look that was chosen is not in site.json");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

check("refusing and replacing .env both name what --force costs", () => {
  // --force rewrites SECRET *and* PASSWORD_SECRET, so the password you had
  // stops working too. Saying only that sessions are invalidated reads as
  // "you will be signed out", not "your password changes", which is how you
  // end up locked out of a site you thought you knew the password to.
  const dir = freshClone();
  try {
    writeFileSync(`${dir}/.env`, "SECRET=existing\n");

    let refusal = "";
    try {
      execFileSync("./bootstrap", { cwd: dir, encoding: "utf8", stdio: "pipe", env: minimalEnv() });
    } catch (error) {
      refusal = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    }

    const replacing = execFileSync("./bootstrap", ["--force"], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: minimalEnv({ INDIEKIT_PASSWORD: "force-warning-1", COMPOSE_FILE: "compose.yml:compose.local.yml" }),
    });

    for (const [name, message] of [["refusal", refusal], ["--force", replacing]]) {
      assert.match(message, /password/i, `the ${name} message does not mention the password`);
      assert.match(message, /session|token/i, `the ${name} message does not mention sessions or tokens`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("the password hash survives Docker Compose's env interpolation", () => {
  // A bcrypt hash is full of `$`, and Compose treats `$` in a .env value as a
  // variable reference: `$2b$10$FzWT…` loses `$FzWT` entirely and the
  // container receives a 55-character corruption of a 60-character hash, which
  // no password can ever match. Reading the file proves nothing — the damage
  // happens between the file and the process, so this reads the value back
  // from inside a container.
  const password = "interpolation-proof-1";
  const dir = freshClone();
  try {
    execFileSync("./bootstrap", {
      cwd: dir,
      stdio: "pipe",
      env: minimalEnv({ INDIEKIT_PASSWORD: password, COMPOSE_FILE: "compose.yml:compose.local.yml" }),
    });

    const seen = execFileSync(
      "docker",
      ["compose", "run", "--rm", "--no-deps", "-T", "--entrypoint", "node", "indiekit",
       "-e", 'process.stdout.write(process.env.PASSWORD_SECRET || "")'],
      { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
        env: minimalEnv({ COMPOSE_FILE: "compose.yml:compose.local.yml" }) },
    ).trim();

    // What bootstrap wrote, with Compose's `$$` turned back into `$`: the
    // container must see exactly that, whatever the hash format.
    const written = readFileSync(join(dir, ".env"), "utf8").match(/^PASSWORD_SECRET=(.*)$/m)[1].replaceAll("$$", "$");
    assert.equal(seen, written, `container saw a ${seen.length}-character value, not the ${written.length} bootstrap wrote`);

    const verified = execFileSync(
      "docker",
      ["compose", "run", "--rm", "--no-deps", "-T", "--entrypoint", "node", "indiekit",
       "-e", 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>import("@indiekit/endpoint-auth/lib/password.js").then(m=>m.verifyPassword(d)).then(r=>process.stdout.write(String(r))))'],
      { cwd: dir, input: password, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
        env: minimalEnv({ COMPOSE_FILE: "compose.yml:compose.local.yml" }) },
    ).trim();

    assert.equal(verified, "true", "the hash the container received does not match the password");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import { addSettings, baseComposeFile, missingSettings, parseExtras, readEnv, renderExtras } from "../bootstrap.lib.mjs";
import { EXTRA_PAGES, POST_EXTRAS } from "../site/_11ty/sitePages.js";

const catalog = JSON.parse(readFileSync("extras.json", "utf8"));

check("every extra has an exact version and an address, and its page is one the theme has", () => {
  for (const [name, extra] of Object.entries(catalog)) {
    for (const { version } of [extra, ...(extra.with ?? [])]) assert.match(version, /^\d+\.\d+\.\d+(-[\w.]+)?$/, name);
    assert.match(extra.path, /^\/[a-z-]+$/, name);
    assert.equal(extra.page, EXTRA_PAGES[name] && `/${EXTRA_PAGES[name].slug}/`, name);
    assert.equal(Boolean(extra.onPosts), POST_EXTRAS.includes(name), name);
  }
});

check("every setting an extra asks for reaches Indiekit", () => {
  const compose = readFileSync("compose.extra.yml", "utf8");
  for (const { name } of missingSettings("", Object.keys(catalog), catalog)) assert.ok(compose.includes(`${name}: \${${name}:-}`), name);
});

check("a setting is asked for until it is answered; an optional one may be empty", () => {
  const names = (env) => missingSettings(env, ["github"], catalog).map(({ name }) => name);
  assert.deepEqual(names(""), ["GITHUB_USERNAME", "GITHUB_TOKEN"]);
  assert.deepEqual(names("GITHUB_USERNAME=\nGITHUB_TOKEN=\n"), ["GITHUB_USERNAME"]);
  assert.deepEqual(names("GITHUB_USERNAME=ada\nGITHUB_TOKEN=\n"), []);
});

check(".env lists an extra's settings, each with what it is, once, and keeps the answers", () => {
  const env = addSettings("SITE_URL=http://localhost\nGITHUB_USERNAME=ada\n", ["cv", "github", "youtube"], catalog);
  assert.equal(env.match(/^GITHUB_USERNAME=.*$/gm).join(), "GITHUB_USERNAME=ada");
  assert.match(env, /^# github\n# GitHub token \(optional.*\n# Create one at https:.*\nGITHUB_TOKEN=$/m);
  assert.match(env, /^# youtube\n# YouTube API key\n# .*\nYOUTUBE_API_KEY=\n# .*\nYOUTUBE_CHANNEL_HANDLE=$/m);
  assert.doesNotMatch(env, /^# cv$/m, "cv has no settings");
  assert.equal(addSettings(env, ["github", "youtube"], catalog), env, "listed twice");
});

check("bootstrap asks for an extra's settings, hides the secret, and asks once", () => {
  const dir = freshClone();
  // On a terminal, with a token in the shell that must not be taken unseen.
  const ask = (...answers) => spawnSync("python3", [join(process.cwd(), "test", "pty-extra.py"), dir, ...answers], { encoding: "utf8", env: minimalEnv({ GITHUB_TOKEN: "from-the-shell" }) });
  try {
    writeFileSync(join(dir, ".env"), "SITE_URL=http://localhost\n");
    const first = ask("ada", "s3cret$x");
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.ok(!first.stdout.includes("s3cret"), "the token was shown");
    const env = readFileSync(join(dir, ".env"), "utf8");
    assert.equal(readEnv(env, "GITHUB_USERNAME"), "ada");
    assert.equal(readEnv(env, "GITHUB_TOKEN"), "s3cret$$x");
    const again = ask();
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.ok(!again.stdout.includes("GitHub"), "asked twice");
    assert.equal(readFileSync(join(dir, ".env"), "utf8"), env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("another version of Indiekit is built from INDIEKIT_SOURCE, under a name of its own, and .env remembers it", () => {
  const dir = freshClone();
  const source = "https://github.com/getindiekit/indiekit.git#refs/pull/1/head";
  const service = (env) => JSON.parse(execFileSync("docker", ["compose", "config", "--format", "json"], { cwd: dir, encoding: "utf8", stdio: "pipe", env: minimalEnv(env) })).services.indiekit;
  try {
    const files = "compose.yml:compose.local.yml";
    execFileSync("./bootstrap", { cwd: dir, input: "", stdio: "pipe", env: minimalEnv({ INDIEKIT_PASSWORD: "abcdefgh", COMPOSE_FILE: files, INDIEKIT_SOURCE: source }) });
    // From .env alone, as a plain `docker compose up -d` reads it.
    const { image, build } = service();
    assert.deepEqual([image, build.context, build.dockerfile], ["indiekit:local", source, "docker/Dockerfile"]);
    const release = service({ COMPOSE_FILE: "compose.yml" });
    assert.match(release.image, /^ghcr\.io\/getindiekit\/indiekit:beta$/);
    assert.match(release.build.context, /indiekit\.git#v\d/, "the release is not built from a release");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("a setting may wait: bootstrap says which, and where to read what to do", () => {
  const dir = freshClone();
  const run = (extra) => spawnSync("./bootstrap", ["--extra", "github"], { cwd: dir, encoding: "utf8", input: "", env: minimalEnv({ INDIEKIT_PASSWORD: "abcdefgh", COMPOSE_FILE: "compose.yml:compose.local.yml", ...extra }) });
  try {
    const missing = run();
    assert.equal(missing.status, 0, missing.stderr);
    assert.match(missing.stderr, /github needs GITHUB_USERNAME\. .*\/code\//);
    assert.doesNotMatch(missing.stderr, /GITHUB_TOKEN/, "an optional setting is not missing");
    assert.equal(readEnv(readFileSync(join(dir, ".env"), "utf8"), "EXTRAS"), "github");
    const given = run({ GITHUB_USERNAME: "ada" });
    assert.equal(given.status, 0, given.stderr);
    assert.doesNotMatch(given.stderr, /needs/);
    assert.equal(readEnv(readFileSync(join(dir, ".env"), "utf8"), "GITHUB_USERNAME"), "ada");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("demo and clean: a new demo asks for nothing about you, and --clean makes it your site", () => {
  const dir = freshClone();
  const read = (file) => readFileSync(join(dir, file), "utf8");
  const run = (args, extra) => spawnSync("./bootstrap", args, { cwd: dir, encoding: "utf8", input: "", env: minimalEnv({ COMPOSE_FILE: "compose.yml:compose.local.yml", ...extra }) });
  try {
    const both = run(["--demo", "--clean"]);
    assert.equal(both.status, 1);
    assert.match(both.stderr, /--demo or --clean, not both/);

    const demo = run(["--demo"], { INDIEKIT_PASSWORD: "abcdefgh" });
    assert.equal(demo.status, 0, demo.stderr);
    assert.equal(readEnv(read(".env"), "DEMO"), "1");
    assert.equal(read("site.json"), read("site.example.json"), "the demo wrote an identity");
    assert.doesNotMatch(demo.stderr, /no author name/);

    // What the site container puts there, and posts of one's own.
    writeFileSync(join(dir, "content/notes/fixture-demo-first.md"), "sample");
    writeFileSync(join(dir, "content/pages/fixture-demo-now.md"), "sample");
    writeFileSync(join(dir, "content/notes/mine.md"), "mine");
    writeFileSync(join(dir, "content/notes/fixture-of-mine.md"), "mine");
    const before = read(".env");
    const clean = run(["--clean"], { INDIEKIT_AUTHOR_NAME: "Sam" });
    assert.equal(clean.status, 0, clean.stderr);
    assert.match(clean.stdout, /Removed 2 sample posts/);
    assert.equal(read(".env"), before.replace(/^DEMO=1$/m, "DEMO=0"), "more than DEMO changed");
    assert.equal(JSON.parse(read("site.json")).author.name, "Sam");
    assert.ok(!existsSync(join(dir, "content/notes/fixture-demo-first.md")) && !existsSync(join(dir, "content/pages/fixture-demo-now.md")));
    assert.equal(read("content/notes/mine.md") + read("content/notes/fixture-of-mine.md"), "minemine");

    // There and back: the identity stays, nothing is asked again.
    const site = read("site.json");
    assert.equal(run(["--demo"]).status, 0);
    assert.equal(run(["--clean"]).status, 0);
    assert.equal(read("site.json"), site);
    assert.equal(readEnv(read(".env"), "DEMO"), "0");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("DEMO=1 builds the whole demo, plugin pages included; DEMO=0 has none of it", () => {
  const image = "indiekit-quickstart-kit-test-demo";
  execFileSync("docker", ["build", "-q", "-f", "site.Dockerfile", "-t", image, "."], { stdio: "pipe" });
  // The entrypoint, up to where it starts to wait for changes.
  const build = (env, beside = "true") => execFileSync("docker", ["run", "--rm", "--network", "none", "--entrypoint", "sh", "-v", `${process.cwd()}/site.json:/config/site.json:ro`, ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]), "-e", "SITE_URL=http://demo.localhost", "-e", "SPEEDLIFY_OFFLINE=1", "-e", "THEME_SAMPLE_POSTS=0", image, "-c",
    `(${beside}) >/dev/null 2>&1 &
     echo old > /site/content/notes/fixture-demo-gone.md
     sed '/^# Waits for a change/,$d' /usr/local/bin/site-entrypoint > /tmp/once.sh && sh /tmp/once.sh >/dev/null 2>&1 || exit 1
     ls -d /site/_site/*/ /site/_site/notes/fixture-demo-*/; cat /site/_site/index.html /site/_site/resume/index.html 2>/dev/null; true`], { encoding: "utf8", stdio: "pipe", maxBuffer: 64 * 1024 * 1024 });
  const demo = build({ DEMO: "1", EXTRAS: "comments" });
  for (const { slug } of Object.values(EXTRA_PAGES)) assert.ok(demo.includes(`/site/_site/${slug}/`), `${slug} is not in the demo`);
  assert.match(demo, /Indiekit demo[\s\S]*Sample data: on your own site/);
  assert.ok(!demo.includes("fixture-demo-gone"), "a sample of an earlier version stayed");
  assert.ok(!demo.includes("localhost:8080"));
  const clean = build({ DEMO: "0" });
  assert.doesNotMatch(clean, /fixture-demo-|Indiekit demo|\/resume\/|Lovelace/);
  // Everything starts at once, and Indiekit takes longer than the site.
  const late = build({ DEMO: "0", EXTRAS: "cv", INDIEKIT_DATA_URL: "http://127.0.0.1:3000" }, "sleep 4; node -e 'require(`http`).createServer((_, response) => response.end(`{}`)).listen(3000)'");
  assert.match(late, /Set up CV/, "the first build did not wait for Indiekit");
});

check("a stack without extras names no extra plugin, file or address", () => {
  const env = { ...minimalEnv(), SITE_URL: "http://localhost", SECRET: "x" };
  const out = execFileSync("docker", ["compose", "--env-file", "/dev/null", "-f", "compose.yml", "config"], { env, stdio: "pipe" }).toString();
  assert.doesNotMatch(out, /@rmdes|EXTRA|podroll/);
  assert.match(out, /image: ghcr\.io\/getindiekit\/indiekit:beta/);
});

check("parseExtras takes names or none, and refuses anything else with the valid names", () => {
  const two = { ...catalog, other: {} };
  assert.deepEqual(parseExtras("podroll, other,podroll", two), ["podroll", "other"]);
  assert.deepEqual(parseExtras("none", catalog), []);
  for (const bad of ["podrol", "", "podroll,none", "constructor"]) assert.throws(() => parseExtras(bad, catalog), /Choose from: podroll, blogroll, rss, cv, github, funkwhale, lastfm, youtube, conversations, comments, linkedin, webmention-sender/, bad);
});

check("extras are added to whichever Compose files are in use, and leave them as they were", () => {
  const env = "SITE_URL=http://localhost\nCOMPOSE_FILE=compose.yml:compose.sqlite.yml\n";
  const on = renderExtras(env, { names: ["podroll"], catalog, composeFile: baseComposeFile(readEnv(env, "COMPOSE_FILE")) });
  assert.equal(readEnv(on, "COMPOSE_FILE"), "compose.yml:compose.sqlite.yml:compose.extra.yml");
  assert.equal(readEnv(on, "EXTRA_PATHS"), "/podrollapi*");
  const composeFile = baseComposeFile(readEnv(on, "COMPOSE_FILE"));
  assert.equal(readEnv(renderExtras(on, { names: [], catalog, composeFile }), "COMPOSE_FILE"), "compose.yml:compose.sqlite.yml");
  assert.equal(baseComposeFile(undefined, true), "compose.yml:compose.override.yml");
});

check("the site builder hears only of extras it shows", () => {
  const forSite = (env) => {
    const dir = mkdtempSync(join(tmpdir(), "indiekit-quickstart-"));
    try {
      writeFileSync(join(dir, ".env"), `SITE_URL=http://localhost\nCOMPOSE_FILE=compose.yml:compose.extra.yml\n${env}`);
      const config = execFileSync("docker", ["compose", "--env-file", join(dir, ".env"), "-f", "compose.yml", "-f", "compose.extra.yml", "config", "--format", "json"], { env: minimalEnv(), stdio: ["pipe", "pipe", "ignore"] });
      return JSON.parse(config).services.site.environment.EXTRAS;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const rendered = (names) => renderExtras("", { names, catalog, composeFile: "compose.yml" });
  assert.equal(forSite(rendered(["webmention-sender"])), "");
  assert.equal(forSite(rendered(["cv", "webmention-sender"])), "cv");
  assert.equal(forSite(rendered(["comments", "webmention-sender"])), "comments", "shown under posts");
  assert.equal(forSite("EXTRAS=podroll\nEXTRA_PATHS=/podrollapi*\n"), "podroll", "a .env written before EXTRA_PAGES lost its pages");
});

check("--extra changes an existing site's extras and nothing else, and none undoes it", () => {
  const dir = freshClone();
  const run = (...args) => spawnSync("./bootstrap", args, { cwd: dir, encoding: "utf8", input: "", env: minimalEnv() });
  const read = (file) => readFileSync(join(dir, file), "utf8");
  try {
    const before = "SITE_URL=http://localhost\nSECRET=keep\nPASSWORD_SECRET=$$2b$$keep\n";
    writeFileSync(join(dir, ".env"), before);
    const site = read("site.json");

    const unknown = run("--extra", "podrol");
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /no extra called podrol\. Choose from: podroll/);
    assert.equal(read(".env"), before, "an unknown name wrote to .env");

    for (const args of [["--extra", "podroll"], ["--extra=podroll"]]) {
      const added = run(...args);
      assert.equal(added.status, 0, added.stderr);
      assert.ok(read(".env").startsWith(before), "a line that was there changed");
      assert.equal(readEnv(read(".env"), "COMPOSE_FILE"), "compose.yml:compose.extra.yml");
    }
    const config = execFileSync("docker", ["compose", "config"], { cwd: dir, env: minimalEnv(), stdio: "pipe" }).toString();
    assert.match(config, /INDIEKIT_IMAGE: ghcr\.io\/getindiekit\/indiekit:beta/);
    assert.doesNotMatch(config, /image: ghcr/, "the build would be saved under the official image's name");
    assert.match(config, /EXTRA_PATHS: \/podrollapi\*/);

    assert.equal(run("--extra", "none").status, 0);
    assert.equal(read(".env"), before);
    assert.equal(read("site.json"), site);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("a new site with every extra gets an image that has them all, and loads them", () => {
  const dir = freshClone();
  const compose = (...args) => execFileSync("docker", ["compose", ...args], { cwd: dir, encoding: "utf8", stdio: "pipe", env: minimalEnv() });
  try {
    execFileSync("./bootstrap", ["--extra", Object.keys(catalog).join(",")], {
      cwd: dir, input: "", stdio: "pipe",
      env: minimalEnv({ INDIEKIT_PASSWORD: "abcdefgh", COMPOSE_FILE: "compose.yml:compose.local.yml", GITHUB_USERNAME: "ada", AUTHOR_NAME: "Ada", FUNKWHALE_INSTANCE: "https://funkwhale.example", FUNKWHALE_USERNAME: "ada", FUNKWHALE_TOKEN: "token", LASTFM_USERNAME: "ada", LASTFM_API_KEY: "key", LINKEDIN_AUTHOR_NAME: "Ada", LINKEDIN_AUTHOR_PROFILE_URL: "https://www.linkedin.com/in/ada", LINKEDIN_CLIENT_ID: "id", LINKEDIN_CLIENT_SECRET: "secret", YOUTUBE_API_KEY: "key", YOUTUBE_CHANNEL_HANDLE: "@ada" }),
    });
    const env = readFileSync(join(dir, ".env"), "utf8");
    assert.equal(readEnv(env, "INDIEKIT_IMAGE"), "indiekit:local");

    compose("build", "indiekit");
    const plugins = compose("run", "--rm", "--no-deps", "-T", "--entrypoint", "node", "indiekit", "-e", `
      process.env.WEBMENTION_IO_TOKEN = "token";
      const { default: config } = await import("/app/indiekit.config.js");
      if (config.plugins.includes("@indiekit/endpoint-webmention-io")) throw new Error("two plugins at /webmentions");
      const loaded = [];
      for (const name of config.plugins.filter((name) => name.startsWith("@rmdes/"))) {
        await import(name);
        loaded.push(name + "@" + JSON.parse(fs.readFileSync("node_modules/" + name + "/package.json", "utf8")).version);
      }
      console.log(loaded.join(" "));`);
    assert.equal(plugins.trim().split("\n").at(-1), Object.values(catalog).flatMap((extra) => [extra, ...(extra.with ?? [])]).map((extra) => `${extra.package}@${extra.version}`).join(" "));

    // A new password on a site with extras: the extras stay, and the hash is only a hash.
    execFileSync("./bootstrap", ["--force"], { cwd: dir, input: "", stdio: "pipe", env: minimalEnv({ INDIEKIT_PASSWORD: "another-one" }) });
    const replaced = readFileSync(join(dir, ".env"), "utf8");
    assert.equal(readEnv(replaced, "GITHUB_USERNAME"), "ada");
    assert.equal(readEnv(replaced, "EXTRAS"), Object.keys(catalog).join(","));
    assert.match(readEnv(replaced, "PASSWORD_SECRET"), /^(\$\$2b\$\$|argon2id:)\S+$/);
    assert.notEqual(readEnv(replaced, "PASSWORD_SECRET"), readEnv(env, "PASSWORD_SECRET"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("Caddy sends an extra's address to Indiekit, and only when it is in use", () => {
  const adapt = (paths) => execFileSync("docker", ["run", "--rm", "-v", `${process.cwd()}/Caddyfile:/etc/caddy/Caddyfile:ro`, "-e", "SITE_URL=http://localhost", ...(paths ? ["-e", `EXTRA_PATHS=${paths}`] : []), "caddy:2-alpine", "caddy", "adapt", "--config", "/etc/caddy/Caddyfile"], { stdio: "pipe" }).toString();
  assert.equal(adapt("/podrollapi* /other*").match(/"\/offline","\/\.well-known\/oauth-authorization-server","\/podrollapi\*","\/other\*"\]/g)?.length, 2);
  assert.doesNotMatch(adapt(), /podroll|EXTRA/);
});

check("a site address with a port answers on that port", () => {
  const dir = freshClone();
  const env = minimalEnv({ COMPOSE_FILE: "compose.yml:compose.local.yml" });
  try {
    execFileSync("./bootstrap", { cwd: dir, input: "", stdio: "pipe", env: { ...env, INDIEKIT_PASSWORD: "abcdefgh", INDIEKIT_SITE_URL: "http://quickstart.localhost:8088" } });
    const file = readFileSync(join(dir, ".env"), "utf8");
    assert.equal(readEnv(file, "HTTP_PORT"), "8088");
    writeFileSync(join(dir, ".env"), file.replace(/^HTTPS_PORT=.*/m, "HTTPS_PORT=8449"));
    execFileSync("docker", ["compose", "up", "-d", "--no-deps", "caddy"], { cwd: dir, stdio: "pipe", env });
    // An empty site, so a 404: what matters is that Caddy is the one answering.
    const headers = execFileSync("curl", ["-sSI", "--retry", "5", "--retry-all-errors", "--retry-delay", "1", "--resolve", "quickstart.localhost:8088:127.0.0.1", "http://quickstart.localhost:8088/"], { encoding: "utf8", stdio: "pipe" });
    assert.match(headers, /^HTTP\/1\.1 404[\s\S]*server: caddy/i);
  } finally {
    spawnSync("docker", ["compose", "down", "-v"], { cwd: dir, stdio: "pipe", env });
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\n${failed === 0 ? "all checks passed" : failed + " failed"}`);
process.exit(failed ? 1 : 0);
