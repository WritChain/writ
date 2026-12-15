# The node has no packages to install: the image is Node.js and this folder.
FROM node:24-alpine
WORKDIR /app
COPY . .
# Blocks, files and the node's own key live in /data. Put a volume there, or the chain starts over with every deploy.
ENV NODE_ENV=production PORT=8080 DATA_PATH=/data
RUN mkdir -p /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:${PORT}/v1/health || exit 1
CMD ["node", "node/index.js"]
