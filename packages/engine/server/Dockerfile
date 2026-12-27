# piopio-server (docs/spec/33 §2): the engine on a machine you rent or have, hosting agents for your Mac.
# Built from a bundle, not from the repo: scripts/server-image.sh bundles the engine and builds this. The bundle is
# JavaScript and WASM only, so one bundle serves linux/amd64 and linux/arm64.
#
# It runs as two containers: Piopio, and the workshop where projects' commands run with no key and no network
# (docs/spec/56 SF37). The two commands are `dockerRuns` in src/host/rent.ts; the app shows them for an address.
#
#   docker logs piopio          # the pairing code and the certificate's fingerprint
#   docker exec piopio piopio-server pair    # a new code
FROM node:22-bookworm-slim
# Published as ghcr.io/antonioaragues/piopio-server (.github/workflows/server-image.yml); the source label links the
# package to the repository on GitHub.
LABEL org.opencontainers.image.source="https://github.com/antonioaragues/piopio" \
	org.opencontainers.image.description="Piopio Server: your Piopio agents and chats on a machine you have, with your Mac off" \
	org.opencontainers.image.licenses="MIT"

# git, Python and ripgrep for Build (PS3, and its search in the workshop), openssl for the server's own certificate, tini to reap what agents start, Chromium
# for the server's own browser (PS3, its browser_* tools), and Tailscale for Private only (33 §5; userspace mode, so
# no TUN device is needed).
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl git openssl python3 ripgrep tini chromium fonts-liberation \
	&& curl -fsSL https://pkgs.tailscale.com/stable/debian/bookworm.noarmor.gpg -o /usr/share/keyrings/tailscale-archive-keyring.gpg \
	&& curl -fsSL https://pkgs.tailscale.com/stable/debian/bookworm.tailscale-keyring.list -o /etc/apt/sources.list.d/tailscale.list \
	&& apt-get update && apt-get install -y --no-install-recommends tailscale \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd --create-home --uid 10001 piopio \
	&& mkdir /data && chown piopio:piopio /data \
	&& mkdir -p /work /run/exec /run/proxy && chown piopio:piopio /run/proxy

COPY --chown=root:root engine/ /opt/piopio/
RUN printf '#!/bin/sh\nexec node /opt/piopio/server.js "$@"\n' > /usr/local/bin/piopio-server && chmod 755 /usr/local/bin/piopio-server

USER piopio
# Chromium's own sandbox needs privileges a container doesn't give; the container is the sandbox here.
ENV PIOPIO_HOME=/data PIOPIO_PORT=8443 PIOPIO_CHROMIUM=/usr/bin/chromium PIOPIO_CHROMIUM_NO_SANDBOX=1
VOLUME /data
EXPOSE 8443
# Its own certificate isn't one Node trusts: the health check alone doesn't check it (it asks itself on loopback).
HEALTHCHECK --interval=60s --timeout=5s CMD NODE_TLS_REJECT_UNAUTHORIZED=0 node -e "fetch('https://127.0.0.1:8443/v1/health').catch(()=>fetch('http://127.0.0.1:8443/v1/health')).then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))" || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "piopio-server"]
