# Deployment on the Synology NAS (DS1520+, DSM 6.2)

Both services run as Docker containers under `/volume1/docker/`:

- `kerair/` — this app, built from `deploy/nas/Dockerfile`, port 8000.
- `homeassistant/` — Home Assistant, host networking, port 8123.

## DSM 6.2 limitations

DSM 6.2 ships Docker 20.10.3, which has no project UI and cannot unpack
zstd-compressed images such as current Home Assistant releases. Two disabled
root tasks in **Control Panel > Task Scheduler** work around this; run them
by hand when needed:

- `kerair-deploy` — rebuilds and restarts Kerair from `/volume1/docker/kerair`.
- `homeassistant-deploy` — downloads the latest Home Assistant image, converts
  it with skopeo so the old Docker can load it, and restarts the container.

Each writes its output to `deploy.log` in its folder. After an upgrade to
DSM 7.2 (Container Manager), plain `docker-compose pull && up -d` works and
the conversion step can be dropped.

## Updating Kerair

Build the front end on the PC (`npm run build` in `frontend/`), copy
`backend/`, `frontend/dist/`, `deploy/nas/Dockerfile`,
`deploy/nas/docker-compose.yml` and `.env` to `/volume1/docker/kerair`
(Dockerfile and compose file at the top level), then run `kerair-deploy`.

## Remote access (Cloudflare Tunnel)

- Tunnel `home-nas`, connector container `cloudflared` in
  `/volume1/docker/cloudflared` (host networking). Its token lives only in
  `.env` in that folder on the NAS.
- Routes: `kerair.ozimut.com` -> `http://localhost:8000`,
  `home.ozimut.com` -> `http://localhost:8123`.
- Both hostnames are behind one Cloudflare Access application (`kerair`,
  policy "Owner only": a single allowed email, one-time code login,
  24-hour sessions).
- Home Assistant trusts the local proxy via the `http:` block in its
  `configuration.yaml` (`use_x_forwarded_for`, `trusted_proxies: 127.0.0.1, ::1`).
- Task `cloudflared-deploy` restarts the connector.
