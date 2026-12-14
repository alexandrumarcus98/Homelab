# malex-ops-agent

Outbound-only VPS telemetry collector, redacted log shipper, and allowlisted command runner for the Edge Ops Dashboard.

## Architecture

- **Zero third-party dependencies:** Python >= 3.12 standard library only.
- **Outbound only:** No listening sockets, no inbound ports, no tunnels.
- **Worker communication:** HTTPS to `https://ops.example.com` authenticated with Cloudflare Access Service Token headers (`CF-Access-Client-Id`, `CF-Access-Client-Secret`) and a dedicated `Authorization: Bearer <AGENT_BEARER_TOKEN>`.
- **Local booth communication:** Loopback-only HTTP (`http://127.0.0.1:8888/api/ops/v1/*`) with `Authorization: Bearer <OPS_API_TOKEN>`.
- **Three supervised loops:**
  1. **Snapshots** (every 60s): `POST /api/ingest/v2`
  2. **Logs** (every 10s): `POST /api/ingest/logs` (redacted, bounded 5,000-line backlog)
  3. **Commands** (25s long-poll): `GET /api/agent/commands?wait=25` -> `POST /api/agent/commands/:id/result`
- **Strict allowlists:** Only containers in `[containers].allowed`, jobs in `[jobs.*]`, and exact action targets are executed. All subprocess calls use `argv` lists with `shell=False`, explicit timeouts, and a minimal sanitized environment.

## Installation (User Systemd Service)

1. Copy the `agent/` directory to `~/.local/share/malex-ops-agent/`:

   ```bash
   mkdir -p ~/.local/share/malex-ops-agent ~/.config/malex-ops-agent ~/.local/state/malex-ops-agent
   rsync -av --delete agent/ ~/.local/share/malex-ops-agent/
   ```

2. Create `~/.config/malex-ops-agent/agent.toml` and `~/.config/malex-ops-agent/agent.env` from the example templates:

   ```bash
   cp agent/agent.example.toml ~/.config/malex-ops-agent/agent.toml
   cp agent/agent.example.env ~/.config/malex-ops-agent/agent.env
   chmod 600 ~/.config/malex-ops-agent/agent.env
   ```

   Edit both files with your host's values (Worker URL, allowlists, WireGuard peer name prefixes, cert hosts, and secrets).

3. Configure an exact-path sudoers drop-in at `/etc/sudoers.d/malex-ops-agent` (validate with `visudo -cf` before installing):

   ```text
   deploy ALL=(root) NOPASSWD: /usr/bin/wg show wg0 dump, /usr/sbin/ufw status verbose, /usr/bin/fail2ban-client status sshd, /usr/bin/systemctl start restic-vps-backup.service
   ```

4. Install and enable the user systemd unit:

   ```bash
   mkdir -p ~/.config/systemd/user
   cp agent/systemd/malex-ops-agent.service ~/.config/systemd/user/
   sudo loginctl enable-linger "$USER"
   systemctl --user daemon-reload
   systemctl --user enable --now malex-ops-agent.service
   ```

5. Inspect logs:

   ```bash
   journalctl --user -u malex-ops-agent.service -n 50 --no-pager
   ```

## Running Tests

From the repository root:

```bash
python3 -m unittest discover -s agent/tests -v
```
