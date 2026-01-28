# Build stage
FROM oven/bun:1 AS builder
WORKDIR /app

# Copy package files
COPY package.json bun.lockb* ./
COPY webapp/client/package.json ./webapp/client/
COPY webapp/server/package.json ./webapp/server/
COPY summarizer/package.json ./summarizer/

# Install dependencies
RUN bun install

# Copy source code
COPY webapp ./webapp
COPY summarizer ./summarizer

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
COPY --from=builder /app/node_modules ./node_modules

# Create data directory
RUN mkdir -p /app/data

EXPOSE 3001

WORKDIR /app/webapp/server
CMD ["bun", "run", "index.ts"]
