#!/bin/bash

# Sync local database to remote Kubernetes pod with progress display

set -e

NAMESPACE="reminisce"
LOCAL_DB="../data/reminisce.db"
REMOTE_PATH="/app/data/reminisce.db"

# Get the pod name
POD=$(kubectl get pods -n "$NAMESPACE" -l app=reminisce -o jsonpath='{.items[0].metadata.name}')

if [ -z "$POD" ]; then
  echo "Error: No pod found with label app=reminisce in namespace $NAMESPACE"
  exit 1
fi

echo "Found pod: $POD"

# Get local file size
LOCAL_SIZE=$(stat -f%z "$LOCAL_DB" 2>/dev/null || stat -c%s "$LOCAL_DB" 2>/dev/null)
LOCAL_SIZE_MB=$(echo "scale=2; $LOCAL_SIZE / 1048576" | bc)

echo "Local database size: ${LOCAL_SIZE_MB}MB"
echo "Starting copy to $POD:$REMOTE_PATH..."

# Start the copy in the background
kubectl cp "$LOCAL_DB" "$NAMESPACE/$POD:$REMOTE_PATH" &
COPY_PID=$!

# Poll the remote file size
echo ""
while kill -0 $COPY_PID 2>/dev/null; do
  REMOTE_SIZE=$(kubectl exec -n "$NAMESPACE" "$POD" -- stat -c%s "$REMOTE_PATH" 2>/dev/null || echo "0")
  if [ "$REMOTE_SIZE" != "0" ] && [ -n "$REMOTE_SIZE" ]; then
    REMOTE_SIZE_MB=$(echo "scale=2; $REMOTE_SIZE / 1048576" | bc)
    PERCENT=$(echo "scale=1; $REMOTE_SIZE * 100 / $LOCAL_SIZE" | bc)
    printf "\rProgress: ${REMOTE_SIZE_MB}MB / ${LOCAL_SIZE_MB}MB (${PERCENT}%%)  "
  fi
  sleep 2
done

# Wait for copy to finish
wait $COPY_PID
COPY_STATUS=$?

echo ""

if [ $COPY_STATUS -eq 0 ]; then
  # Verify final size
  FINAL_SIZE=$(kubectl exec -n "$NAMESPACE" "$POD" -- stat -c%s "$REMOTE_PATH" 2>/dev/null || echo "0")
  FINAL_SIZE_MB=$(echo "scale=2; $FINAL_SIZE / 1048576" | bc)
  echo "Copy complete! Remote size: ${FINAL_SIZE_MB}MB"
  
  if [ "$FINAL_SIZE" = "$LOCAL_SIZE" ]; then
    echo "✓ Size verified"
  else
    echo "⚠ Size mismatch: local=$LOCAL_SIZE, remote=$FINAL_SIZE"
  fi
else
  echo "Error: Copy failed with status $COPY_STATUS"
  exit 1
fi
