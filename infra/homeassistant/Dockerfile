# Pinned to the release that `stable` pointed to on 2026-12-21 (so adding a component never silently upgrades HA).
ARG HA_VERSION=2026.12.3
FROM ghcr.io/home-assistant/home-assistant:${HA_VERSION}
# Official Xiaomi Home integration, pinned release (update by changing the tag in a commit).
ARG XIAOMI_HOME_TAG=v0.5.0
RUN apk add --no-cache git \
 && git clone --depth 1 --branch ${XIAOMI_HOME_TAG} https://github.com/XiaoMi/ha_xiaomi_home.git /tmp/xh \
 && mkdir -p /defaults/custom_components \
 && cp -r /tmp/xh/custom_components/xiaomi_home /defaults/custom_components/ \
 && rm -rf /tmp/xh \
 && apk del git
# Unofficial TCL Home cloud integration (read-only phase), pinned release. Remove this block and the start.sh lines to roll back.
# The upstream repo has no release tags; this commit is manifest version 3.16.0 (2026-05-22).
ARG TCL_HOME_COMMIT=fdba4d7a0b8213f4f68a74b4ce0f932343802b6b
RUN apk add --no-cache git \
 && git clone -q https://github.com/nemesa/ha-tcl-home-unofficial-integration.git /tmp/tcl \
 && git -C /tmp/tcl checkout -q ${TCL_HOME_COMMIT} \
 && cp -r /tmp/tcl/custom_components/tcl_home_unofficial /defaults/custom_components/ \
 && rm -rf /tmp/tcl \
 && apk del git
# Railway mounts a volume at /config; start.sh installs the configuration profile chosen by HA_CONFIG_PROFILE.
COPY configuration.default.yaml configuration.minimal.yaml /defaults/
COPY start.sh /start.sh
RUN chmod +x /start.sh
ENTRYPOINT ["/start.sh"]
