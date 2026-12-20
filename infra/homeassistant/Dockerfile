FROM ghcr.io/home-assistant/home-assistant:stable
# Official Xiaomi Home integration, pinned release (update by changing the tag in a commit).
ARG XIAOMI_HOME_TAG=v0.5.0
RUN apk add --no-cache git \
 && git clone --depth 1 --branch ${XIAOMI_HOME_TAG} https://github.com/XiaoMi/ha_xiaomi_home.git /tmp/xh \
 && mkdir -p /defaults/custom_components \
 && cp -r /tmp/xh/custom_components/xiaomi_home /defaults/custom_components/ \
 && rm -rf /tmp/xh \
 && apk del git
# Railway mounts a volume at /config; seed it once with a proxy-aware configuration.
COPY configuration.yaml /defaults/configuration.yaml
COPY start.sh /start.sh
RUN chmod +x /start.sh
ENTRYPOINT ["/start.sh"]
