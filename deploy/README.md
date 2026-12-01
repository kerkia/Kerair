# Deployment on the Synology NAS (DS1520+, DSM 7.4)

The services run as Docker containers (Container Manager) under
`/volume1/docker/`:

- `kerair/` — this app, built from `deploy/nas/Dockerfile`, port 8000.
- `homeassistant/` — Home Assistant, host networking, port 8123.
- `cloudflared/` — the Cloudflare Tunnel connector.

## Root tasks

The NAS was upgraded from DSM 6.2.4 to DSM 7.4.1 (via 7.0.1 and 7.3.2).
Disabled root tasks in **Control Panel > Task Scheduler** date from the DSM 6.2
setup and can still be run by hand:

- `kerair-deploy` — rebuilds and restarts Kerair from `/volume1/docker/kerair`.
- `homeassistant-deploy` — downloads the latest Home Assistant image, converts
  it with skopeo (needed by the old Docker 20.10.3, no longer required with
  Container Manager) and restarts the container.
- `cloudflared-deploy` — restarts the tunnel connector.

Each writes its output to `deploy.log` in its folder. On DSM 7, creating or
editing a root task asks for the account password. Container Manager's
**Project** view can manage the same compose files instead.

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
- `kerair.ozimut.com` is behind a Cloudflare Access application (`kerair`,
  policy "Owner only": a single allowed email, one-time code login,
  24-hour sessions).
- `home.ozimut.com` is not behind Access (since 2026-12-01), so family members
  and the Home Assistant phone app can sign in directly. Home Assistant's own
  login is the only barrier: one account per person, regular users not
  administrators, two-step login on admin accounts. After 5 failed logins an
  address is banned (`login_attempts_threshold: 5` in `config/.storage/http`);
  bans are listed in `config/ip_bans.yaml` and removed by deleting the line and
  restarting Home Assistant.
- Login method: the "One-time PIN" identity provider must be added in Zero
  Trust (Integrations > Identity providers); new teams only have "Cloudflare".
- Home Assistant must trust the local proxy (`127.0.0.1`, `::1`). Since
  Home Assistant 2026.8 this is set in Settings > System > Network (stored in
  `config/.storage/http`); the `http:` block in `configuration.yaml` is ignored.
- Task `cloudflared-deploy` restarts the connector.

## Atmocube in Home Assistant

`deploy/homeassistant/atmocube.yaml` defines 16 `sensor.atmocube_*` entities
that Home Assistant reads every minute from Kerair's local feed
(`http://127.0.0.1:8000/api/latest`). On the NAS it sits in
`/volume1/docker/homeassistant/config/` and is loaded by this line in
`configuration.yaml`:

```yaml
rest: !include atmocube.yaml
```

Restart the `homeassistant` container after changing it.

The "Air" dashboard is `deploy/homeassistant/dashboards/atmocube.yaml`
(on the NAS: `config/dashboards/atmocube.yaml`), registered in
`configuration.yaml`:

```yaml
lovelace:
  dashboards:
    atmocube-air:
      mode: yaml
      title: Air
      icon: mdi:air-filter
      show_in_sidebar: true
      filename: dashboards/atmocube.yaml
```

It is a file-based dashboard: edit the file, not the Home Assistant UI.

Its gauges are our own card, `deploy/homeassistant/www/atmocube-gauge.js`
(`custom:atmo-gauge-card`; on the NAS: `config/www/atmocube-gauge.js`),
loaded by this block in `configuration.yaml`:

```yaml
frontend:
  themes: !include_dir_merge_named themes
  extra_module_url:
    - /local/atmocube-gauge.js?v=2
```

After changing the card, raise the `?v=` number (so browsers fetch the new
file) and restart the `homeassistant` container. The dashboard file alone
needs no restart, only a page reload.

## Cameras and Speakers dashboards

Two more file-based dashboards, registered next to `atmocube-air` under
`lovelace > dashboards` as `kerair-cameras` (`dashboards/cameras.yaml`) and
`kerair-speakers` (`dashboards/speakers.yaml`).

- **Cameras**: the six wired Reolink cameras. Under each picture,
  `www/kerair-recordings.js` (`custom:kerair-recordings-card`) lists the clips
  the camera recorded that day, read from the camera's own storage through the
  Reolink integration; tap a clip to play it, use the arrows to change day.
  It is loaded by a second `extra_module_url` line
  (`/local/kerair-recordings.js?v=2`).
- **Speakers**: the four Sonos speakers, with whole-house buttons (group all,
  separate, pause all), playback controls and a volume slider per room.
