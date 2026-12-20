FROM ghcr.io/home-assistant/home-assistant:stable
# Railway mounts a volume at /config; seed it once with a proxy-aware configuration.
COPY configuration.yaml /defaults/configuration.yaml
COPY start.sh /start.sh
RUN chmod +x /start.sh
ENTRYPOINT ["/start.sh"]
