# mc-command-bot

A Mineflayer-based Minecraft: Java Edition bot that can be controlled two ways:

1. **In-game chat** — anyone (or only `OWNER_USERNAME`, recommended) can type `!<command> <args>` in chat.
2. **HTTP API** — send `POST /command` with a JSON body and the `x-api-key` header.

## Commands

`help`, `status`, `players`, `inventory`, `say <msg>`, `whisper <player> <msg>`,
`come [player]`, `goto <x> <y> <z>`, `follow [player]`, `stop`, `jump`,
`look <yaw> <pitch>` / `look at <player>`, `equip <item>`, `eat`, `drop <item> [count]`,
`attack [player]`, `mine <block> [count]`, `collect <block> [count]`, `place <item>`,
`respawn`, `disconnect`, `reconnect`

## Environment variables

See `.env.example`. Set these as Render environment variables (do not commit a real `.env`).

- `MC_HOST` / `MC_PORT` — server address
- `MC_AUTH` — `offline` (cracked/private servers) or `microsoft` (premium servers requiring a real account)
- `MC_USERNAME` — bot's in-game name (or the Microsoft account email if `MC_AUTH=microsoft`)
- `OWNER_USERNAME` — only this player's `!commands` are obeyed
- `API_KEY` — shared secret for the HTTP API

## Running locally

```
npm install
cp .env.example .env   # then edit it
npm start
```

## Deploying on Render

- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Add the environment variables above in the Render dashboard

If `MC_AUTH=microsoft`, watch the Render logs (or `GET /logs`) right after the first
deploy — mineflayer will print a Microsoft device-code login link and code that you
need to open and enter once. After that, Render's persistent env keeps you logged in
until the token expires.

## HTTP API

```
GET  /health                        -> {ok:true}, no auth required
GET  /status     (x-api-key header) -> bot connection + health/position
GET  /players    ...
GET  /commands   -> list of supported commands
GET  /logs?n=100 -> recent log lines
POST /command    -> {"cmd": "come", "args": ["SomePlayer"]}
```

## Important: server rules

Only point this at servers you own, or where you have explicit permission to run bots.
Many public servers (including competitive PvP/anticheat servers) prohibit automation in
their rules, and using it there can get accounts banned or be considered cheating against
other players.
