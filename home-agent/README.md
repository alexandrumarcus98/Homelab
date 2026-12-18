# home-agent

Outbound-only reporter that lists the devices on your home network and pushes a small snapshot to the Edge Ops Dashboard's **Devices** page. Run it on any always-on (or mostly-on) Linux machine at home.

- **Python 3.10+, standard library only.** Needs `ip` and `ping` (standard on Ubuntu). Optional: `sudo apt install ieee-data` for vendor names.
- **No root, no listening ports, no VPN.** It pings your private subnet once per cycle (private ranges only, at most 1,024 hosts), reads `ip neigh`, and sends HTTPS to the Worker.
- **View only.** It cannot control devices.
- **Privacy.** MAC and IP addresses never leave the machine. Each device is sent as a 12-character id keyed with a secret in `~/.config/home-agent/id.key`, plus the name you gave it, a kind, the vendor and last-seen time. Phones that use a randomized Wi-Fi address show as "Private address" and may appear as a new device when the address rotates; turn off "private Wi-Fi address" for your home network on the phone for stable tracking.

## Worker setup

1. Add a Worker secret `HOME_BEARER_TOKEN` (a new random value, separate from `AGENT_BEARER_TOKEN`).
2. Reuse the existing Cloudflare Access service token for machine ingest (same `CF_INGEST_ACCESS_AUD`), or create a dedicated one.

## Install on Ubuntu

```bash
mkdir -p ~/.local/share/home-agent ~/.config/home-agent
rsync -av home-agent/home_agent ~/.local/share/home-agent/
cp home-agent/home-agent.example.json ~/.config/home-agent/config.json
cp home-agent/home-agent.example.env ~/.config/home-agent/home-agent.env
chmod 600 ~/.config/home-agent/home-agent.env
```

Edit both files: the Worker URL, your device names (find MACs with `ip neigh`), and the three secrets. Then try it without sending anything:

```bash
cd ~/.local/share/home-agent && set -a && . ~/.config/home-agent/home-agent.env && set +a && python3 -m home_agent --print
```

Enable the user service:

```bash
mkdir -p ~/.config/systemd/user
cp home-agent/systemd/home-agent.service ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now home-agent.service
journalctl --user -u home-agent.service -n 20 --no-pager
```

If the machine is off, the Devices page shows its data as stale after 10 minutes.

## Tests

```bash
cd home-agent && python3 -m unittest discover -s tests -t . -v
```
