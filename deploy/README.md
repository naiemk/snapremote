# Mockup deploy (vibed-infra, product `srdemo`)

Clickable UX mockup served by nginx behind the shared VPS gateway.
URL: https://snapremote.57-131-150-182.sslip.io (no DNS needed; sslip.io maps the name to the VPS IP).

The repo is private, so the VPS installs from a copied `dist/` and a side-loaded image.

```bash
# local
bash deploy/package.sh
(cd mockup && npm run build) && docker build -f deploy/Dockerfile.mockup-prebuilt -t ghcr.io/naiemk/snapremote-mockup:main .
docker save ghcr.io/naiemk/snapremote-mockup:main | gzip | ssh ovh-vps 'gunzip | docker load'
ssh ovh-vps 'mkdir -p ~/srdemo/dist'
rsync -a --delete deploy/srdemo/dist/ ovh-vps:srdemo/dist/

# on the VPS (first install; the gateway step also re-issues the shared LE cert with our host added)
D=~/srdemo/dist
mkdir -p ~/services/srdemo/ui ~/services/srdemo/gateway
cd ~/services/srdemo/ui && PULL=0 PRODUCT_RAW=$D PACKAGECONFIG_URL=$D/packageconfig.yaml bash $D/install-ui.sh && PULL=0 ./start-ui.sh
cd ~/services/srdemo/gateway && PRODUCT_RAW=$D PACKAGECONFIG_URL=$D/packageconfig.yaml bash $D/install-gateway.sh
```

Update: rebuild the image, `docker save | ssh docker load`, then on the VPS run `cd ~/services/srdemo/ui && PULL=0 ./start-ui.sh`.
`.github/workflows/mockup.yml` also pushes a private GHCR image; to let the VPS pull it, `docker login ghcr.io` there with a read:packages token and enable ui autoUpdate.
