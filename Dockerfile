FROM node:24-alpine

WORKDIR /app
COPY package.json tsconfig.json ./
COPY migrations ./migrations
COPY portal ./portal
COPY src ./src
COPY tests ./tests

EXPOSE 4310
ENV CLINIX_HOST=0.0.0.0
ENV CLINIX_PORT=4310

CMD ["node", "--test", "tests/*.test.ts"]
