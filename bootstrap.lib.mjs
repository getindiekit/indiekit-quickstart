import { randomBytes } from "node:crypto";

/** The theme's designs (site/_11ty/looks.js), its default first. */
export const LOOKS = ["blocks", "daybook", "front"];

/**
 * A signing key for JWTs. Random, never derived from the password: it signs
 * auth tokens, so anyone able to reproduce it could mint them.
 * @returns {string} 64 hexadecimal characters
 */
export const generateSecret = () => randomBytes(32).toString("hex");

/**
 * The host part of the site URL, for the container's extra_hosts entry
 * @param {string} siteUrl - The site's full URL
 * @returns {string} Hostname without port, since extra_hosts needs a bare hostname
 */
export const deriveSiteHost = (siteUrl) => new URL(siteUrl).hostname;

/**
 * Fill the env template, keeping its comments: they explain each key, and a
 * newcomer reads this file more often than the README.
 * @param {string} template - Contents of .env.example
 * @param {object} values - One property per key to set
 * @returns {string} Contents for .env
 */
/**
 * Escape a value so Docker Compose passes it to the container unchanged
 *
 * Compose treats `$` in a .env value as the start of a variable reference and
 * substitutes it away. A bcrypt hash is full of them: `$2b$10$FzWT…` reaches
 * the container as `$2b$10/…`, several characters shorter and matching no
 * password anyone could type. Doubling each `$` is how Compose is told to
 * mean the character itself. Images after Beta 32 write argon2id values,
 * which contain no `$`, so for them this returns the value unchanged.
 *
 * Kept separate from `renderEnv`, which writes what it is given: only values
 * Compose will interpolate need this, and the caller knows which those are.
 * @param {string} value - Raw value
 * @returns {string} Value safe to write into .env
 */
export const escapeForCompose = (value) => String(value).replaceAll("$", "$$$$");

export const renderEnv = (template, values) => {
  let output = template;

  for (const [key, value] of Object.entries(values)) {
    const line = new RegExp(`^${key}=.*$`, "m");
    output = line.test(output)
      ? output.replace(line, () => `${key}=${value}`)
      : `${output.trimEnd()}\n${key}=${value}\n`;
  }

  return output;
};

/**
 * Fill the site.json template. Parsed and re-serialised rather than patched as
 * text, so the result is valid JSON whatever the answers contain.
 * @param {string} template - Contents of site.json
 * @param {object} answers - Identity answers
 * @returns {string} Contents for site.json
 */
export const renderSiteJson = (template, answers) => {
  const site = JSON.parse(template);

  site.name = answers.name;
  site.description = answers.description;
  site.timezone = answers.timezone;
  site.theme = { ...site.theme, look: answers.look };
  site.author = {
    name: answers.authorName,
    url: answers.authorUrl,
    note: answers.authorNote,
    me: answers.authorMe,
  };

  return `${JSON.stringify(site, undefined, 2)}\n`;
};

/** The Compose file that turns extras on, and the keys that belong to it. */
const EXTRA_FILE = "compose.extra.yml";
const EXTRA_KEYS = ["EXTRAS", "EXTRA_PAGES", "EXTRA_PATHS", "INDIEKIT_IMAGE", "COMPOSE_FILE"];
const EXTRA_COMMENT = "# Optional plugins. ./bootstrap --extra writes these lines; run it again to change them.";

/**
 * Read one value from .env
 * @param {string} env - Contents of .env
 * @param {string} key - Key
 * @returns {string|undefined} Value, if set
 */
export const readEnv = (env, key) => env.match(new RegExp(`^${key}=(.+)$`, "m"))?.[1];

/**
 * The settings the chosen extras still need an answer for. One that may be left
 * empty counts as answered once it is in .env.
 * @param {string} env - Contents of .env
 * @param {Array<string>} names - Chosen extras
 * @param {object} catalog - Contents of extras.json
 * @returns {Array<object>} Settings, as listed in extras.json
 */
export const missingSettings = (env, names, catalog) =>
  names
    .flatMap((name) => catalog[name].settings ?? [])
    .filter(({ name, required }) => !new RegExp(`^${name}=${required ? "." : ""}`, "m").test(env));

/**
 * List the settings of the chosen extras in .env, each under a comment that says
 * what it is and where to get it. Those already there stay as they are.
 * @param {string} env - Contents of .env
 * @param {Array<string>} names - Chosen extras
 * @param {object} catalog - Contents of extras.json
 * @returns {string} Contents for .env
 */
export const addSettings = (env, names, catalog) => {
  let output = env;

  for (const extra of names) {
    const lines = (catalog[extra].settings ?? [])
      .filter(({ name }) => !new RegExp(`^${name}=`, "m").test(output))
      .flatMap(({ name, question, help }) => [`# ${question}`, ...(help ? [`# ${help}`] : []), `${name}=`]);
    if (lines.length > 0) output = `${output.trimEnd()}\n\n# ${extra}\n${lines.join("\n")}\n`;
  }

  return output;
};

/**
 * The extras named on the command line
 * @param {string} answer - Comma-separated names, or `none`
 * @param {object} catalog - Contents of extras.json
 * @returns {Array<string>} Names
 * @throws {Error} When a name is not in the catalog
 */
export const parseExtras = (answer, catalog) => {
  const names = [...new Set(String(answer).split(",").map((name) => name.trim()).filter(Boolean))];
  if (names.length === 1 && names[0] === "none") return [];

  const unknown = names.filter((name) => !Object.hasOwn(catalog, name));
  if (names.length === 0 || unknown.length > 0) {
    throw new Error(
      `${unknown.length > 0 ? `There is no extra called ${unknown.join(", ")}` : "--extra needs a name"}. ` +
        `Choose from: ${Object.keys(catalog).join(", ")}, separated by commas, or none.`,
    );
  }

  return names;
};

/**
 * The Compose files in use without extras, for COMPOSE_FILE
 * @param {string} [current] - COMPOSE_FILE as set now
 * @param {boolean} [hasOverride] - Whether compose.override.yml exists, which
 *   Compose reads by itself only while COMPOSE_FILE is not set
 * @returns {string} File names separated by colons
 */
export const baseComposeFile = (current, hasOverride = false) =>
  (current ?? "").split(":").filter((file) => file && file !== EXTRA_FILE).join(":") ||
  (hasOverride ? "compose.yml:compose.override.yml" : "compose.yml");

/**
 * Set or remove the extras in .env, leaving every other line as it is
 * @param {string} env - Contents of .env
 * @param {object} options - Options
 * @param {Array<string>} options.names - Chosen extras
 * @param {object} options.catalog - Contents of extras.json
 * @param {string} options.composeFile - Compose files in use without extras
 * @param {string} [options.image] - Indiekit image to add the extras to, when it
 *   is not the one in compose.yml
 * @returns {string} Contents for .env
 */
export const renderExtras = (env, { names, catalog, composeFile, image }) => {
  const kept = env
    .split("\n")
    .filter((line) => line !== EXTRA_COMMENT && !EXTRA_KEYS.some((key) => line.startsWith(`${key}=`)))
    .join("\n")
    .trimEnd();

  const lines = names.length > 0
    ? [
        EXTRA_COMMENT,
        `EXTRAS=${names.join(",")}`,
        `EXTRA_PAGES=${names.filter((name) => catalog[name].page || catalog[name].onPosts).join(",")}`,
        `EXTRA_PATHS=${names.map((name) => `${catalog[name].path}*`).join(" ")}`,
        ...(image ? [`INDIEKIT_IMAGE=${image}`] : []),
        `COMPOSE_FILE=${composeFile}:${EXTRA_FILE}`,
      ]
    // Other files chosen besides the extras' own stay chosen.
    : ["compose.yml", "compose.yml:compose.override.yml"].includes(composeFile)
      ? []
      : [`COMPOSE_FILE=${composeFile}`];

  return `${[kept, ...(lines.length > 0 ? ["", ...lines] : [])].join("\n")}\n`;
};
