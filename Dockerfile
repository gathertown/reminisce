# Build stage
FROM oven/bun:1 AS builder
WORKDIR /app

# Copy package files
COPY webapp/package.json webapp/bun.lockb* ./webapp/
COPY webapp/client/package.json ./webapp/client/

# Install dependencies
WORKDIR /app/webapp
RUN bun install
WORKDIR /app/webapp/client
RUN bun install

# Copy source code
WORKDIR /app
COPY config ./config
COPY webapp ./webapp

# Build the client
WORKDIR /app/webapp/client
RUN bun run build

# Production stage
FROM oven/bun:1-slim
WORKDIR /app

# Copy built client
COPY --from=builder /app/webapp/client/dist ./webapp/client/dist

# Copy server source and dependencies
COPY --from=builder /app/webapp/server ./webapp/server
COPY --from=builder /app/webapp/node_modules ./webapp/node_modules
COPY --from=builder /app/webapp/package.json ./webapp/

# Create data directory
RUN mkdir -p /app/data

EXPOSE 3001

WORKDIR /app/webapp/server
CMD ["bun", "run", "index.ts"]
