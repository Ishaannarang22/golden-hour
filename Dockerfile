# Hosted bridge: docker build -t golden-hour . && docker run -p 7788:7788 -v gh-data:/data golden-hour
FROM node:22-alpine
WORKDIR /app
COPY bridge ./bridge
COPY core ./core
COPY extension ./extension
# Set TZ to your time zone: the bridge uses it for "today" and for cron schedules.
ENV GOLDEN_HOUR_HOST=0.0.0.0 GOLDEN_HOUR_HOME=/data TZ=UTC
EXPOSE 7788
CMD ["node", "bridge/server.mjs"]
