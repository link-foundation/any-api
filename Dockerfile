FROM node:24-bookworm-slim
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright ANY_API_HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && chmod -R a+rX /ms-playwright
COPY src/ src/
COPY bin/ bin/
USER node
COPY examples/browser.js examples/
RUN node examples/browser.js
EXPOSE 8080
ENTRYPOINT ["node", "bin/example-package-name.js"]
CMD ["serve"]
