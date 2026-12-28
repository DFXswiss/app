FROM node:24-alpine
WORKDIR /srv
COPY wallet-link.mjs ./
USER node
# 3000: front-api's wallet-api upstream (WALLET_API_URL), passed on to wallet-api. 3999: control and health (tests only).
EXPOSE 3000 3999
CMD ["node", "wallet-link.mjs"]
