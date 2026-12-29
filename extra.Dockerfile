# The Indiekit image plus the optional plugins chosen with ./bootstrap --extra.
ARG INDIEKIT_IMAGE=ghcr.io/getindiekit/indiekit:beta
FROM ${INDIEKIT_IMAGE}
ARG EXTRAS
COPY --chown=node:node extras.json /tmp/extras.json
# Keeps only the chosen entries, in /app/extras.json: indiekit.config.js loads
# the plugins it finds there, so it never names one that is not installed.
# --legacy-peer-deps: the plugins ask for Indiekit, which this image is, and npm
# cannot match two of them to a package of the workspace.
RUN node -e ' \
  const all = JSON.parse(fs.readFileSync("/tmp/extras.json", "utf8")); \
  const chosen = process.env.EXTRAS.split(",").map((name) => [name, all[name]]); \
  fs.writeFileSync("extras.json", JSON.stringify(Object.fromEntries(chosen))); \
  console.log(chosen.flatMap(([, extra]) => [extra, ...(extra.with ?? [])]).map((extra) => `${extra.package}@${extra.version}`).join("\n"));' \
  > /tmp/packages \
  && npm install --no-save --omit=dev --ignore-scripts --no-audit --no-fund --legacy-peer-deps $(cat /tmp/packages) \
  && npm cache clean --force
