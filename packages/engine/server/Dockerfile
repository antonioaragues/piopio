# piopio-server (docs/spec/33 §2): the engine on a machine you rent or have, hosting agents for your Mac.
# Built from a bundle, not from the repo: scripts/server-image.sh bundles the engine and builds this. The bundle is
# JavaScript and WASM only, so one bundle serves linux/amd64 and linux/arm64.
#
#   docker run -d --name piopio --restart unless-stopped -p 443:8443 -v piopio:/data \
#     -e PIOPIO_PUBLIC_HOST=<this machine's address> piopio-server
#   docker logs piopio          # the pairing code and the certificate's fingerprint
#   docker exec piopio piopio-server pair    # a new code
FROM node:22-bookworm-slim

# git and Python for Build later (PS3), openssl for the server's own certificate, tini to reap what agents start.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates git openssl python3 tini \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd --create-home --uid 10001 piopio \
	&& mkdir /data && chown piopio:piopio /data

COPY --chown=root:root engine/ /opt/piopio/
RUN printf '#!/bin/sh\nexec node /opt/piopio/server.js "$@"\n' > /usr/local/bin/piopio-server && chmod 755 /usr/local/bin/piopio-server

USER piopio
ENV PIOPIO_HOME=/data PIOPIO_PORT=8443
VOLUME /data
EXPOSE 8443
HEALTHCHECK --interval=60s --timeout=5s CMD node -e "fetch('https://127.0.0.1:8443/v1/health').catch(()=>fetch('http://127.0.0.1:8443/v1/health')).then(()=>process.exit(0),()=>process.exit(1))" || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "piopio-server"]
