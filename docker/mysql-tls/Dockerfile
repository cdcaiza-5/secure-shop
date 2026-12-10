FROM mysql:8.4

COPY entrypoint.sh /usr/local/bin/secureshop-mysql-tls.sh
RUN chmod 0555 /usr/local/bin/secureshop-mysql-tls.sh

ENTRYPOINT ["/usr/local/bin/secureshop-mysql-tls.sh"]
CMD ["mysqld"]