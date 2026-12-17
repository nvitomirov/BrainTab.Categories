ARG POSTGRES_IMAGE=postgres:17-alpine
FROM ${POSTGRES_IMAGE}
RUN apk add --no-cache age bash coreutils findutils
COPY --chmod=755 scripts/backup-database.sh /usr/local/bin/backup-database
RUN bash -n /usr/local/bin/backup-database
ENTRYPOINT ["/usr/local/bin/backup-database"]
CMD []
