FROM traefik:v3.6

COPY traefik.yml /etc/traefik/traefik.yml
COPY routes.yml /etc/traefik/routes.yml
COPY traefik.render.yml.template /etc/traefik/traefik.render.yml.template
COPY routes.render.yml.template /etc/traefik/routes.render.yml.template
COPY render-entrypoint.sh /usr/local/bin/render-entrypoint.sh
RUN chmod 0555 /usr/local/bin/render-entrypoint.sh
