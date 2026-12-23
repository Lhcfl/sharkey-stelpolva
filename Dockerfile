# syntax = docker/dockerfile:1.20

ARG NODE_VERSION=24-alpine3.22

FROM node:${NODE_VERSION} as build

RUN apk add git linux-headers alpine-sdk pixman pango cairo cairo-dev pango-dev pixman-dev

ENV PYTHONUNBUFFERED=1
RUN apk add --update python3 && ln -sf python3 /usr/bin/python
RUN apk add py3-pip py3-setuptools

RUN corepack enable

WORKDIR /sharkey

# Copy dependency manifests first so source changes don't invalidate pnpm install.
# --parents keeps all manifests in one layer instead of one layer per file.
COPY --parents \
	package.json \
	pnpm-lock.yaml \
	pnpm-workspace.yaml \
	.npmrc \
	locales/package.json \
	packages/backend/package.json \
	packages/frontend/package.json \
	packages/frontend-embed/package.json \
	packages/frontend-shared/package.json \
	packages/megalodon/package.json \
	packages/misskey-bubble-game/package.json \
	packages/misskey-js/package.json \
	packages/misskey-js/generator/package.json \
	packages/misskey-reversi/package.json \
	packages/shared/package.json \
	packages/stub/package.json \
	packages/sw/package.json \
	/sharkey/

RUN pnpm config set fetch-retries 5
RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	pnpm i --frozen-lockfile --aggregate-output

COPY --link . ./

RUN git submodule update --init --recursive
RUN pnpm build
RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	node scripts/trim-deps.js \
	&& mkdir -p /runtime/packages/frontend /runtime/packages/frontend-embed \
	&& mv packages/frontend/assets /runtime/packages/frontend/assets \
	&& mv packages/frontend-embed/assets /runtime/packages/frontend-embed/assets \
	&& pnpm prune \
	&& rm -r node_modules packages/frontend packages/frontend-shared packages/frontend-embed packages/sw locales \
	&& rm -r packages/shared packages/misskey-js/generator
RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	pnpm i --prod --frozen-lockfile --aggregate-output
RUN rm -rf .git

FROM node:${NODE_VERSION}

ARG UID="991"
ARG GID="991"

RUN apk add ffmpeg tini jemalloc pixman pango cairo libpng librsvg font-noto font-noto-cjk font-noto-thai \
	&& corepack enable \
	&& addgroup -g "${GID}" sharkey \
	&& adduser -D -u "${UID}" -G sharkey -h /sharkey sharkey \
	&& mkdir /sharkey/files \
	&& chown sharkey:sharkey /sharkey/files \
	&& find / -type d -path /sys -prune -o -type d -path /proc -prune -o -type f -perm /u+s -exec chmod u-s {} \; \
	&& find / -type d -path /sys -prune -o -type d -path /proc -prune -o -type f -perm /g+s -exec chmod g-s {} \;

USER sharkey
WORKDIR /sharkey

# Runtime dependencies first: this layer is reused as long as the lockfile is unchanged.
COPY --chown=sharkey:sharkey --parents --from=build \
	/sharkey/./node_modules \
	/sharkey/./packages/backend/node_modules \
	/sharkey/./packages/megalodon/node_modules \
	/sharkey/./packages/misskey-bubble-game/node_modules \
	/sharkey/./packages/misskey-js/node_modules \
	/sharkey/./packages/misskey-reversi/node_modules \
	/sharkey/

# Application files in a single layer; --parents keeps the workspace layout
# without creating one layer per COPY like the old per-package copies did.
# Sources: root manifests, build output, frontend assets (staged under /runtime),
# backend, and the workspace packages needed at runtime. locales, frontend,
# frontend-embed, frontend-shared, shared, and sw are bundled into the build output.
COPY --chown=sharkey:sharkey --parents --from=build \
	/sharkey/./package.json \
	/sharkey/./pnpm-workspace.yaml \
	/sharkey/./built \
	/sharkey/./fluent-emojis \
	/sharkey/./tossface-emojis/dist \
	/runtime/./packages/frontend/assets \
	/runtime/./packages/frontend-embed/assets \
	/sharkey/./packages/backend/package.json \
	/sharkey/./packages/backend/built \
	/sharkey/./packages/backend/scripts/check_connect.js \
	/sharkey/./packages/backend/ormconfig.js \
	/sharkey/./packages/backend/migration \
	/sharkey/./packages/backend/assets \
	/sharkey/./packages/megalodon/package.json \
	/sharkey/./packages/megalodon/built \
	/sharkey/./packages/misskey-bubble-game/package.json \
	/sharkey/./packages/misskey-bubble-game/built \
	/sharkey/./packages/misskey-js/package.json \
	/sharkey/./packages/misskey-js/built \
	/sharkey/./packages/misskey-reversi/package.json \
	/sharkey/./packages/misskey-reversi/built \
	/sharkey/./packages/stub/package.json \
	/sharkey/./packages/stub/index.js \
	/sharkey/

# re-install pnpm into the final image
RUN corepack install

ENV LD_PRELOAD=/usr/lib/libjemalloc.so.2
ENV NODE_ENV=production
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["pnpm", "run", "migrateandstart"]
