FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY contracts ./contracts
COPY artifacts ./artifacts
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY test ./test
ENV HOST=0.0.0.0
ENV PORT=8795
EXPOSE 8795
CMD ["node", "src/server.mjs"]
