// Minecraft Java Edition command bot
// - Connects to a server with mineflayer
// - Exposes an HTTP API so commands can be triggered remotely
// - Also listens for in-game chat commands from a trusted owner

const express = require('express');
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const collectBlock = require('mineflayer-collectblock').plugin;
const toolPlugin = require('mineflayer-tool').plugin;
const pvpPlugin = require('mineflayer-pvp').plugin;

const {
  MC_HOST,
  MC_PORT = '25565',
  MC_USERNAME = 'CommandBot',
  MC_VERSION,               // leave unset to auto-detect
  MC_AUTH = 'offline',       // 'offline' or 'microsoft'
  MC_PASSWORD,               // only used for some offline/cracked auth servers that check password
  OWNER_USERNAME = '',       // in-game username allowed to issue "!" chat commands
  API_KEY = 'changeme',      // required header x-api-key for the HTTP API
  PORT = '3000',
  CHAT_PREFIX = '!',
  AUTO_RECONNECT = 'true',
} = process.env;

if (!MC_HOST) {
  console.error('MC_HOST env var is required (the Minecraft server address).');
  process.exit(1);
}

const LOG_BUFFER = [];
function log(line) {
  const stamped = `[${new Date().toISOString()}] ${line}`;
  console.log(stamped);
  LOG_BUFFER.push(stamped);
  if (LOG_BUFFER.length > 500) LOG_BUFFER.shift();
}

let bot = null;
let botStatus = 'disconnected';
let reconnectTimer = null;

function createBot() {
  botStatus = 'connecting';
  log(`Connecting to ${MC_HOST}:${MC_PORT} as ${MC_USERNAME} (auth=${MC_AUTH})...`);

  const options = {
    host: MC_HOST,
    port: parseInt(MC_PORT, 10),
    username: MC_USERNAME,
    auth: MC_AUTH === 'microsoft' ? 'microsoft' : 'offline',
  };
  if (MC_VERSION) options.version = MC_VERSION;
  if (MC_PASSWORD) options.password = MC_PASSWORD;

  bot = mineflayer.createBot(options);

  bot.loadPlugin(pathfinder);
  bot.loadPlugin(collectBlock);
  bot.loadPlugin(toolPlugin);
  bot.loadPlugin(pvpPlugin);

  bot.once('spawn', () => {
    botStatus = 'connected';
    log(`Bot spawned in world. Health=${bot.health} Food=${bot.food}`);
    const defaultMove = new Movements(bot);
    bot.pathfinder.setMovements(defaultMove);
  });

  bot.on('chat', (username, message) => {
    log(`CHAT <${username}> ${message}`);
    if (username === bot.username) return;
    if (message.startsWith(CHAT_PREFIX)) {
      if (OWNER_USERNAME && username !== OWNER_USERNAME) {
        bot.chat("Sorry, I only take commands from my owner.");
        return;
      }
      const [cmd, ...args] = message.slice(CHAT_PREFIX.length).trim().split(/\s+/);
      runCommand(cmd, args).then((result) => {
        if (result) bot.chat(String(result).slice(0, 200));
      }).catch((err) => {
        bot.chat(`Error: ${err.message}`.slice(0, 200));
      });
    }
  });

  bot.on('kicked', (reason) => log(`Kicked: ${JSON.stringify(reason)}`));
  bot.on('error', (err) => log(`Error: ${err.message}`));
  bot.on('end', (reason) => {
    botStatus = 'disconnected';
    log(`Disconnected: ${reason}`);
    if (AUTO_RECONNECT === 'true' && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        createBot();
      }, 10000);
    }
  });

  // Microsoft device-code auth is printed by mineflayer/prismarine-auth to stdout;
  // it will also show up here so it's visible via the HTTP /logs endpoint.
  bot._client?.on?.('session', () => log('Microsoft auth session established.'));
}

// ---------- Command implementations ----------

function requireBot() {
  if (!bot || botStatus !== 'connected') throw new Error('Bot is not connected right now.');
}

function findPlayer(name) {
  const entry = bot.players[name];
  if (!entry || !entry.entity) throw new Error(`Can't see player "${name}" right now.`);
  return entry.entity;
}

function findNearestEntity(predicate) {
  return bot.nearestEntity(predicate);
}

const commands = {
  help: async () => Object.keys(commands).sort().join(', '),

  status: async () => {
    requireBot();
    const pos = bot.entity.position;
    return `HP:${bot.health?.toFixed(1)} Food:${bot.food} Pos:${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)} Dim:${bot.game?.dimension}`;
  },

  players: async () => {
    requireBot();
    return Object.keys(bot.players).join(', ') || '(no one visible)';
  },

  inventory: async () => {
    requireBot();
    const items = bot.inventory.items().map((i) => `${i.name} x${i.count}`);
    return items.length ? items.join(', ') : '(empty)';
  },

  say: async (args) => {
    requireBot();
    const msg = args.join(' ');
    bot.chat(msg);
    return `Said: ${msg}`;
  },

  whisper: async (args) => {
    requireBot();
    const [target, ...rest] = args;
    bot.whisper(target, rest.join(' '));
    return `Whispered ${target}`;
  },

  come: async (args) => {
    requireBot();
    const [name] = args;
    const target = name ? findPlayer(name) : findPlayer(OWNER_USERNAME);
    const { x, y, z } = target.position;
    bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 2));
    return `Heading to ${name || OWNER_USERNAME}`;
  },

  goto: async (args) => {
    requireBot();
    const [x, y, z] = args.map(Number);
    if ([x, y, z].some(Number.isNaN)) throw new Error('Usage: goto <x> <y> <z>');
    bot.pathfinder.setGoal(new goals.GoalBlock(x, y, z));
    return `Heading to ${x} ${y} ${z}`;
  },

  follow: async (args) => {
    requireBot();
    const [name] = args;
    const target = name ? findPlayer(name) : findPlayer(OWNER_USERNAME);
    bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true);
    return `Following ${name || OWNER_USERNAME}`;
  },

  stop: async () => {
    requireBot();
    bot.pathfinder.setGoal(null);
    bot.clearControlStates();
    return 'Stopped';
  },

  jump: async () => {
    requireBot();
    bot.setControlState('jump', true);
    setTimeout(() => bot.setControlState('jump', false), 300);
    return 'Jumped';
  },

  look: async (args) => {
    requireBot();
    if (args[0] === 'at' && args[1]) {
      const target = findPlayer(args[1]);
      await bot.lookAt(target.position.offset(0, target.height, 0));
      return `Looking at ${args[1]}`;
    }
    const [yaw, pitch] = args.map(Number);
    if ([yaw, pitch].some(Number.isNaN)) throw new Error('Usage: look <yaw> <pitch> | look at <player>');
    await bot.look(yaw, pitch, true);
    return 'Looked';
  },

  equip: async (args) => {
    requireBot();
    const name = args.join(' ');
    const item = bot.inventory.items().find((i) => i.name.includes(name));
    if (!item) throw new Error(`No item matching "${name}" in inventory.`);
    await bot.equip(item, 'hand');
    return `Equipped ${item.name}`;
  },

  eat: async () => {
    requireBot();
    const food = bot.inventory.items().find((i) => bot.registry.foodsByName[i.name]);
    if (!food) throw new Error('No food in inventory.');
    await bot.equip(food, 'hand');
    await bot.consume();
    return `Ate ${food.name}`;
  },

  drop: async (args) => {
    requireBot();
    const count = args[args.length - 1] && !Number.isNaN(Number(args[args.length - 1])) ? Number(args.pop()) : null;
    const name = args.join(' ');
    const item = bot.inventory.items().find((i) => i.name.includes(name));
    if (!item) throw new Error(`No item matching "${name}".`);
    await bot.toss(item.type, null, count || item.count);
    return `Dropped ${name}`;
  },

  attack: async (args) => {
    requireBot();
    const [name] = args;
    let target;
    if (name) {
      target = bot.players[name]?.entity || findNearestEntity((e) => e.name === name || e.displayName === name);
    } else {
      target = findNearestEntity((e) => e.type === 'hostile' || e.kind === 'Hostile mobs');
    }
    if (!target) throw new Error('No target found.');
    bot.pvp ? bot.pvp.attack(target) : bot.attack(target);
    return `Attacking ${name || target.displayName || target.name}`;
  },

  mine: async (args) => {
    requireBot();
    const blockName = args[0];
    if (!blockName) throw new Error('Usage: mine <blockName> [count]');
    const count = parseInt(args[1], 10) || 1;
    const mcData = require('minecraft-data')(bot.version);
    const blockType = mcData.blocksByName[blockName];
    if (!blockType) throw new Error(`Unknown block "${blockName}".`);
    const blocks = bot.findBlocks({ matching: blockType.id, maxDistance: 32, count });
    if (!blocks.length) throw new Error(`No "${blockName}" found nearby.`);
    for (const pos of blocks) {
      const block = bot.blockAt(pos);
      await bot.dig(block);
    }
    return `Mined ${blocks.length} ${blockName}`;
  },

  collect: async (args) => {
    requireBot();
    const blockName = args[0];
    const count = parseInt(args[1], 10) || 1;
    const mcData = require('minecraft-data')(bot.version);
    const blockType = mcData.blocksByName[blockName];
    if (!blockType) throw new Error(`Unknown block "${blockName}".`);
    const blocks = bot.findBlocks({ matching: blockType.id, maxDistance: 32, count });
    if (!blocks.length) throw new Error(`No "${blockName}" found nearby.`);
    const targets = blocks.map((pos) => bot.blockAt(pos));
    await bot.collectBlock.collect(targets);
    return `Collected ${targets.length} ${blockName}`;
  },

  place: async (args) => {
    requireBot();
    const name = args.join(' ');
    const item = bot.inventory.items().find((i) => i.name.includes(name));
    if (!item) throw new Error(`No item matching "${name}".`);
    await bot.equip(item, 'hand');
    const refBlock = bot.blockAtCursor(5) || bot.blockAt(bot.entity.position.offset(0, -1, 0));
    if (!refBlock) throw new Error('No reference block to place against.');
    await bot.placeBlock(refBlock, { x: 0, y: 1, z: 0 });
    return `Placed ${item.name}`;
  },

  respawn: async () => {
    requireBot();
    bot.respawn();
    return 'Respawned';
  },

  disconnect: async () => {
    requireBot();
    bot.quit();
    return 'Disconnected';
  },

  reconnect: async () => {
    if (bot) bot.quit();
    setTimeout(createBot, 1000);
    return 'Reconnecting...';
  },
};

async function runCommand(cmd, args = []) {
  const fn = commands[cmd];
  if (!fn) throw new Error(`Unknown command "${cmd}". Try "help".`);
  return fn(args);
}

// ---------- HTTP API ----------

const app = express();
app.use(express.json());

app.use((req, res, next) => {
  if (req.path === '/health') return next();
  const key = req.header('x-api-key');
  if (key !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  next();
});

app.get('/health', (req, res) => res.json({ ok: true }));

app.get('/status', async (req, res) => {
  try {
    res.json({ botStatus, result: botStatus === 'connected' ? await commands.status() : null });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/logs', (req, res) => {
  const n = parseInt(req.query.n, 10) || 100;
  res.json({ logs: LOG_BUFFER.slice(-n) });
});

app.get('/commands', (req, res) => res.json({ commands: Object.keys(commands).sort() }));

app.post('/command', async (req, res) => {
  const { cmd, args } = req.body || {};
  try {
    const result = await runCommand(cmd, args || []);
    res.json({ ok: true, result: result ?? null });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

app.listen(parseInt(PORT, 10), () => log(`HTTP API listening on port ${PORT}`));

createBot();
