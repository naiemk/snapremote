# Mockup deploy (vibed-infra, product `srdemo`)

Clickable UX mockup served by nginx behind the shared VPS gateway.
URL: https://snapremote.57-131-150-182.sslip.io (no DNS needed; sslip.io maps the name to the VPS IP).

The repo is private, so the VPS installs from a copied `dist/` and a side-loaded image.

```bash
# local
bash deploy/package.sh
(cd mockup && npm run build) && docker build -f deploy/Dockerfile.mockup-prebuilt -t ghcr.io/naiemk/snapremote-mockup:main .
docker save ghcr.io/naiemk/snapremote-mockup:main | gzip | ssh ovh-vps 'gunzip | docker load'
rsync -a --delete deploy/srdemo/dist/ ovh-vps:srdemo/dist/

# on the VPS
cd ~/srdemo/dist
PULL=0 PACKAGECONFIG_URL=$PWD/packageconfig.yaml PRODUCT_RAW=$PWD bash install-ui.sh
PACKAGECONFIG_URL=$PWD/packageconfig.yaml PRODUCT_RAW=$PWD bash install-gateway.sh
~/services/gateway/setup-tls.sh snapremote.57-131-150-182.sslip.io   # Let's Encrypt
```

Update: rebuild the image, `docker save | ssh docker load`, then on the VPS run `PULL=0 bash ~/srdemo/dist/update-ui.sh`.
`.github/workflows/mockup.yml` also pushes a private GHCR image; to let the VPS pull it, `docker login ghcr.io` there with a read:packages token and enable ui autoUpdate.
