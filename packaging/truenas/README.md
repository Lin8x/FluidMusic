# TrueNAS SCALE

TrueNAS SCALE 24.10 and later runs Docker Compose apps directly.

1. **Apps > Discover Apps > ⋮ > Install via YAML.**
2. Name it `fluidmusic` and paste [the Portainer stack](../portainer/stack.yml).
3. Replace `${FLUIDMUSIC_MUSIC:-/srv/music}` with your music dataset, for example
   `/mnt/tank/music`. To keep the data on a dataset too, replace the `fm-data` volume with a host
   path such as `/mnt/tank/apps/fluidmusic:/data`, and give that dataset to UID 10001
   (`chown 10001:10001 /mnt/tank/apps/fluidmusic`).
4. Open `http://<truenas-ip>:8920`. The admin token is in the data folder's `admin-token` file.

TrueNAS updates the app when you click **Update** in the Apps list. Leave
`FLUIDMUSIC_UPDATE=notify` so the app tells you when a new version is out.
