# Hosted bridge: docker build -t golden-hour . && docker run -p 7788:7788 -v gh-data:/data golden-hour
FROM node:22-alpine
WORKDIR /app
COPY bridge ./bridge
COPY core ./core
COPY extension ./extension
# TZ is only used until a dashboard reports the person's time zone; after that, "today" and routine times follow theirs.
ENV GOLDEN_HOUR_HOST=0.0.0.0 GOLDEN_HOUR_HOME=/data TZ=UTC
EXPOSE 7788
CMD ["node", "bridge/server.mjs"]
