FROM docker.io/library/node:24-alpine
WORKDIR /app
COPY src/ src/
COPY bin/ bin/
COPY integration/retention.test.mjs integration/retention.test.mjs
ENV ENVSHIELD_RETENTION_DRILL=disposable
CMD ["node", "--test", "integration/retention.test.mjs"]
