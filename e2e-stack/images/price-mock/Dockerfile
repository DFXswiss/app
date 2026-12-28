FROM node:24-alpine
WORKDIR /srv
COPY server.mjs ./
USER node
# 8080: the price paths the wallet-api sync service asks. 8081: control and health (tests only).
EXPOSE 8080 8081
CMD ["node", "server.mjs"]
