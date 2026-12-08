FROM node:24-alpine
WORKDIR /srv
COPY gateway.mjs ./
USER node
# 3000: the DFX API host the browser calls (/v1/wallet/* to wallet-api, the rest to the API). 3999: control and
# health (tests only).
EXPOSE 3000 3999
CMD ["node", "gateway.mjs"]
