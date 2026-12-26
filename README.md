# Monadoring

<div align="center">

![Monadoring](https://img.shields.io/badge/Monadoring-Validator%20Monitor-22c55e?style=for-the-badge)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-black?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)

**Real-time monitoring and alerting tool for Monad validators.**

[Features](#features) • [Quick Start](#quick-start) • [Configuration](#configuration) • [Alerts](#alerts) • [API](https://monval.huginn.tech/monad-validator-api)

</div>

---

<div align="center">

![Monadoring Dashboard](public/screenshot.png)

*Validator dashboard with uptime visualization. Example: https://monadoring.huginn.tech/*

<img width="905" height="355" alt="image" src="public/logs.png" />

</div>

## Features

<details>
<summary><strong>🖥️ Validator Dashboard</strong></summary>
<br>
Web dashboard running on port 3030 with dark/light theme support. Shows the last 50 rounds of each validator, its 24h uptime and missed blocks, your RPCs, and whether the node is in sync.
</details>

<details>
<summary><strong>📡 RPC Endpoints</strong></summary>
<br>
Used to display <strong>Current Height</strong>. Auto-failover when primary goes down. Alerts when all RPCs are offline for 3+ minutes.
</details>

<details>
<summary><strong>🔔 Telegram, Discord & Slack Alerting (Optional)</strong></summary>
<br>
Get instant notifications across Telegram, Discord, and Slack for:
<ul>
<li>every missed block, and the recovery</li>
<li>a change of the validator's place in the active set</li>
<li>a node the Monad Foundation reports as out of sync, without metrics, or not on the recommended Monad version</li>
<li>a validator API without new data for 5 minutes</li>
</ul>
Enable <code>RPC_ALERTS=on</code> to also monitor RPC endpoints (offline/online, failover, all RPCs down alerts).
</details>

<details>
<summary><strong>📟 PagerDuty Integration(Optional)</strong></summary>
<br>
Opens an incident when a validator misses <strong>5 or more consecutive rounds</strong> and resolves it when the validator finalizes again. Mainnet only by default; threshold and networks are configurable in the <code>.env</code> file.
</details>

<details>
<summary><strong>⚡ No Node Required</strong></summary>
<br>
This alerting/monitoring system <strong>does not require a Monad Node</strong>. Just fill in your <code>.env</code> file properly.
</details>

<details>
<summary><strong>🌐 Monad Validator API</strong></summary>
<br>
All validator events are fetched from <a href="https://monval.huginn.tech/monad-validator-api">Monad Validator API</a>. Node sync and version status come from the Monad Foundation's public validator data, renewed about every five minutes.
</details>

Supports both Mainnet and Testnet.



## Quick Start

**Requirements:** Node.js 22+ and npm. Run it as a regular user, not as root.

### Option 1: PM2 (Recommended)

```bash
# Clone the repository
git clone https://github.com/Huginn-Tech/monadoring.git
cd monadoring

# Install dependencies
npm install

# Copy and configure environment
cp .env.example .env
nano .env  # Edit your configuration

# Build the project
npm run build

# Install PM2 globally (if not already installed)
npm install -g pm2

# Start with PM2
pm2 start npm --name "monadoring" -- start

# Save PM2 process list (auto-restart on reboot)
pm2 save

# (Optional) Enable PM2 startup on boot
pm2 startup

# Dashboard available at http://localhost:3030 (this host only).
# To serve it publicly, put a reverse proxy (Caddy, nginx) in front.
```

**Useful PM2 Commands:**
```bash
pm2 status              # Check status
pm2 logs monadoring     # View logs
pm2 restart monadoring  # Restart app
pm2 stop monadoring     # Stop app
pm2 delete monadoring   # Remove from PM2
```

### Option 2: Docker

```bash
# Clone the repository
git clone https://github.com/Huginn-Tech/monadoring.git
cd monadoring

# Copy and configure environment
cp .env.example .env
nano .env  # Edit your configuration

# Start with Docker
docker compose up -d

# Dashboard available at http://localhost:3030 (this host only).
# To serve it publicly, put a reverse proxy (Caddy, nginx) in front.
```

## Configuration

Create a `.env` file in the root directory (copy from `.env.example`):

```bash
# ============================================
# VALIDATORS
# ============================================
# Comma-separated validator IDs to monitor
# Can be numeric IDs or secp addresses
MAINNET_VALIDATORS=1,2
TESTNET_VALIDATORS=1,2

# ============================================
# RPC ENDPOINTS
# ============================================
# Comma-separated RPC endpoints (first one is primary)
MAINNET_RPCS=https://monad-rpc.huginn.tech,https://rpc.monad.xyz,https://rpc1.monad.xyz,https://rpc3.monad.xyz
TESTNET_RPCS=https://monad-testnet-rpc.huginn.tech,https://rpc-testnet.monadinfra.com,https://testnet-rpc.monad.xyz

# Enable RPC health check alerts (on/off)
# Checks all RPCs every 1 minute and alerts on:
# - RPC going offline/online
# - Primary to secondary failover
RPC_ALERTS=off

# ============================================
# SERVER (Dashboard Port)
# ============================================
PORT=3030
# Listen address. Keep 127.0.0.1 and publish through a reverse proxy.
HOSTNAME=127.0.0.1

# ============================================
# TELEGRAM ALERTS (Optional)
# ============================================
# Get bot token from @BotFather on Telegram
# Chat ID can be obtained from @userinfobot
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=

# ============================================
# DISCORD ALERTS (Optional)
# ============================================
# Create a webhook in Discord: Server Settings > Integrations > Webhooks
DISCORD_WEBHOOK_URL=

# ============================================
# SLACK ALERTS (Optional)
# ============================================
# Create an Incoming Webhook: https://api.slack.com/messaging/webhooks
SLACK_WEBHOOK_URL=

# ============================================
# PAGERDUTY ALERTS (Optional)
# ============================================
# Get routing key from PagerDuty service integration
PAGERDUTY_ROUTING_KEY=
# Consecutive missed rounds that open an incident; it resolves when the
# validator finalizes again
PAGERDUTY_THRESHOLD=5
# Networks that page (comma-separated); testnet misses only go to chat
PAGERDUTY_NETWORKS=mainnet
```

### Configuration Details

| Variable | Required | Description |
|----------|----------|-------------|
| `MAINNET_VALIDATORS` | ✅ | Validator ID(s) for Mainnet |
| `TESTNET_VALIDATORS` | ❌ | Validator ID(s) for Testnet |
| `MAINNET_RPCS` | ✅ | RPC endpoints for Mainnet. Public endpoints only: the list is built into the dashboard and every visitor's browser calls it |
| `TESTNET_RPCS` | ❌ | RPC endpoints for Testnet |
| `RPC_ALERTS` | ❌ | RPC monitoring: offline/failover/all-down alerts (on/off, default: off) |
| `PORT` | ❌ | Dashboard port (default: 3030) |
| `HOSTNAME` | ❌ | Listen address (default in `.env.example`: 127.0.0.1) |
| `TELEGRAM_BOT_TOKEN` | ❌ | Telegram bot token |
| `TELEGRAM_CHAT_ID` | ❌ | Telegram chat/group ID |
| `DISCORD_WEBHOOK_URL` | ❌ | Discord webhook URL |
| `SLACK_WEBHOOK_URL` | ❌ | Slack Incoming Webhook URL |
| `PAGERDUTY_ROUTING_KEY` | ❌ | PagerDuty routing key |
| `PAGERDUTY_THRESHOLD` | ❌ | Consecutive misses before PagerDuty alert (default: 5) |
| `PAGERDUTY_NETWORKS` | ❌ | Networks that page, comma-separated (default: mainnet) |


## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- Built for the [Monad](https://monad.xyz) ecosystem
- Powered by [Huginn Tech](https://huginn.tech)

---


