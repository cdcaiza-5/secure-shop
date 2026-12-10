ARG POSTGRES_VERSION=18
FROM postgres:${POSTGRES_VERSION}-alpine

COPY entrypoint.sh /usr/local/bin/secureshop-postgres-tls.sh
COPY pg_hba.conf /etc/secureshop/pg_hba.conf
RUN chmod 0555 /usr/local/bin/secureshop-postgres-tls.sh

ENTRYPOINT ["/usr/local/bin/secureshop-postgres-tls.sh"]
CMD ["postgres"]