const fs = require('fs');
const path = require('path');

const { start: startNgrok, stop: stopNgrok } = require('./ngrok');
const Toolbox = require('./toolbox');
const { createWebServer } = require('./web');

const configPath = path.resolve(__dirname, 'config.json');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    console.warn('Failed to load config.json', err.message);
    return {};
  }
}

let config = loadConfig();

const protocol = require('bedrock-protocol');

const TARGET_HOST = () => config.target?.host ?? 'geo.hivebedrock.network';
const TARGET_PORT = () => config.target?.port ?? 19132;
const LISTEN_HOST = () => config.listen?.host ?? '0.0.0.0';
const LISTEN_PORT = () => config.listen?.port ?? 19132;
const AUTH_MODE = () => (config.auth || 'offline').toLowerCase();

const isOffline = () => AUTH_MODE() === 'offline';

console.log('Starting MCPE Proxy');
console.log(`  listen: ${LISTEN_HOST()}:${LISTEN_PORT()}`);
console.log(`  target: ${TARGET_HOST()}:${TARGET_PORT()}`);
console.log(`  auth:   ${AUTH_MODE()}`);

(async () => {
  let ngrokInfo = null;

  const startNgrokTunnel = async () => {
    try {
      ngrokInfo = await startNgrok(LISTEN_PORT(), config.ngrokAuthToken);
      if (ngrokInfo) {
        console.log('ngrok public address:', ngrokInfo.host + ':' + ngrokInfo.port);
        console.log('Share this address with clients (use UDP on your client).');
      }
    } catch (err) {
      console.warn('ngrok tunnel failed to start (continue anyway):', err.message);
    }
  };

  const restartNgrok = async () => {
    try {
      await stopNgrok();
    } catch (err) {
      // ignore
    }
    await startNgrokTunnel();
  };

  await startNgrokTunnel();

  const webPort = config.uiPort || 3000;
  const web = createWebServer({
    configPath,
    onReloadConfig: (updated) => {
      config = updated;
      console.log('Config reloaded from web UI');
    },
    onRestartNgrok: restartNgrok,
  });

  web.listen(webPort, () => {
    console.log(`Web control panel available at http://localhost:${webPort}`);
  });

  const server = protocol.createServer({
    host: LISTEN_HOST(),
    port: LISTEN_PORT(),
    offline: isOffline(),
    motd: {
      name: 'Nexis Proxy',
      description: 'MCPE Proxy with Toolbox',
      protocol: 473,
    },
  });

  server.on('connection', (client) => {
    // Reload config for each connection so web UI changes apply instantly.
    config = loadConfig();

    const microsoft = config.microsoft || {};
    const username = microsoft.displayName || client.username;

    const upstreamOptions = {
      host: TARGET_HOST(),
      port: TARGET_PORT(),
      offline: isOffline(),
      username,
    };

    if (microsoft.accessToken) {
      upstreamOptions.auth = {
        accessToken: microsoft.accessToken,
        xuid: microsoft.xuid,
        displayName: username,
      };
    }

    const upstream = protocol.createClient(upstreamOptions);

    const toolbox = new Toolbox(client, upstream, {
      ...config.toolbox,
      commandPrefix: config.commandPrefix || './',
      welcomeMessage: config.welcomeMessage,
      customCommands: config.customCommands,
    });

    const forward = (src, dst, handler) => {
      src.on('packet', (name, packet) => {
        try {
          const shouldForward = handler(name, packet);
          if (shouldForward !== false) {
            dst.queue(name, packet);
          }
        } catch (err) {
          console.warn('Packet handling error', err);
        }
      });
    };

    forward(client, upstream, (name, packet) => toolbox.onClientPacket(name, packet));
    forward(upstream, client, (name, packet) => toolbox.onServerPacket(name, packet));

    const cleanup = () => {
      toolbox.dispose();
      upstream.end();
      client.end();
    };

    client.on('end', cleanup);
    upstream.on('end', cleanup);
    client.on('error', cleanup);
    upstream.on('error', cleanup);
  });

  server.on('listening', () => {
    console.log('Proxy is listening');
  });

  server.on('error', (err) => {
    console.error('Proxy server error', err);
  });
})();
