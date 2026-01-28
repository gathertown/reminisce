# Deploying Reminisce to Kubernetes

## Prerequisites

- Access to the Gather dev Kubernetes cluster
- Docker registry access (`gathertown/reminisce`)
- VPN connected to access the internal ingress

## Build and Push Docker Image

```bash
# From the repo root
docker build -t gathertown/reminisce:latest .
docker push gathertown/reminisce:latest
```

## Create the Secret

Before deploying, create the Slack token secret:

```bash
kubectl create namespace reminisce

kubectl create secret generic reminisce-secrets \
  --namespace=reminisce \
  --from-literal=SLACK_TOKEN=xoxb-your-actual-token
```

## Copy the Database

The SQLite database needs to be copied to the persistent volume. After the PVC is created:

```bash
# Find the pod name
kubectl get pods -n reminisce

# Copy the database file
kubectl cp data/reminisce.db reminisce/<pod-name>:/app/data/reminisce.db
```

## Bootstrap Local Data from Production

To copy the database from a running pod to your local machine for development:

```bash
# Find the pod name
kubectl get pods -n reminisce

# Copy the database from the pod to your local data directory
kubectl cp reminisce/<pod-name>:/app/data/reminisce.db data/reminisce.db
```

This gives you a copy of all imported Slack data and generated summaries without needing to re-import from scratch.

## Deploy

```bash
# Preview what will be applied
kubectl kustomize deploy/kubernetes/kustomize/reminisce/overlays/development

# Apply to cluster
kubectl apply -k deploy/kubernetes/kustomize/reminisce/overlays/development
```

## Access

Once deployed and VPN connected, access at:
- https://reminisce.dev.gather.town

## Updating

To update the deployment after code changes:

```bash
# Rebuild and push
docker build -t gathertown/reminisce:latest .
docker push gathertown/reminisce:latest

# Restart the deployment to pull the new image
kubectl rollout restart deployment/reminisce -n reminisce
```
