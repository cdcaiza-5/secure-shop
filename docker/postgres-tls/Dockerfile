ARG POSTGRES_VERSION=18
FROM postgres:${POSTGRES_VERSION}-alpine

COPY entrypoint.sh /usr/local/bin/secureshop-postgres-tls.sh
COPY pg_hba.conf /etc/secureshop/pg_hba.conf
RUN sed -i 's/\r$//' /usr/local/bin/secureshop-postgres-tls.sh \
    && chmod 0555 /usr/local/bin/secureshop-postgres-tls.sh

ENTRYPOINT ["/usr/local/bin/secureshop-postgres-tls.sh"]
CMD ["postgres"]
