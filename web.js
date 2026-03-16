const fs = require('fs');
const path = require('path');
const express = require('express');

function readConfig(configPath) {
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    return null;
  }
}

function writeConfig(configPath, config) {
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}

function createWebServer({ configPath, onReloadConfig, onRestartNgrok }) {
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  app.get('/', (req, res) => {
    const config = readConfig(configPath) || {};
    res.send(generateHtml(config));
  });

  app.post('/config', (req, res) => {
    const config = readConfig(configPath) || {};
    const updates = req.body || {};

    const merged = { ...config };
    for (const [key, value] of Object.entries(updates)) {
      if (key.includes('.')) {
        const parts = key.split('.');
        let cursor = merged;
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          if (i === parts.length - 1) {
            cursor[part] = value;
          } else {
            if (!cursor[part] || typeof cursor[part] !== 'object') {
              cursor[part] = {};
            }
            cursor = cursor[part];
          }
        }
      } else {
        merged[key] = value;
      }
    }

    writeConfig(configPath, merged);
    if (typeof onReloadConfig === 'function') onReloadConfig(merged);
    res.redirect('/');
  });

  app.post('/commands', (req, res) => {
    const config = readConfig(configPath) || {};
    const commands = Array.isArray(req.body.commands) ? req.body.commands : config.customCommands || [];
    const merged = { ...config, customCommands: commands };
    writeConfig(configPath, merged);
    if (typeof onReloadConfig === 'function') onReloadConfig(merged);
    res.redirect('/');
  });

  app.post('/ngrok/restart', async (req, res) => {
    if (typeof onRestartNgrok === 'function') {
      try {
        await onRestartNgrok();
        res.redirect('/');
      } catch (err) {
        res.status(500).send(`Failed to restart ngrok: ${err.message}`);
      }
    } else {
      res.status(501).send('ngrok restart not supported');
    }
  });

  return app;
}

function generateHtml(config) {
  const safe = (v) => String(v ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const prefix = safe(config.commandPrefix || './');
  const welcome = safe(config.welcomeMessage || 'Nexis proxy connected run /.cmds for help');
  const ngrokToken = safe(config.ngrokAuthToken || '');
  const customCommands = Array.isArray(config.customCommands) ? config.customCommands : [];

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Nexis Proxy Control</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 900px; margin: 0 auto; padding: 16px; }
    header { display: flex; justify-content: space-between; align-items: center; }
    nav a { margin-right: 12px; text-decoration: none; color: #0366d6; }
    section { margin-top: 24px; }
    textarea { width: 100%; height: 180px; font-family: monospace; }
    input, select, textarea { padding: 8px; margin: 4px 0; border: 1px solid #ccc; border-radius: 4px; }
    button { padding: 10px 14px; background: #0366d6; border: none; color: white; border-radius: 6px; cursor: pointer; }
    button:hover { background: #024d9c; }
    .card { padding: 16px; border: 1px solid #ddd; border-radius: 8px; margin-bottom: 16px; background: #fafafa; }
    .small { font-size: 0.9em; color: #444; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Nexis Proxy Control</h1>
      <div class="small">Command prefix: <strong>${prefix}</strong></div>
    </div>
    <div>
      <a href="#config">Config</a>
      <a href="#proxy">Proxy</a>
      <a href="#commands">Custom</a>
      <a href="#credits">Credits</a>
    </div>
  </header>

  <section id="config" class="card">
    <h2>Configuration</h2>
    <form method="post" action="/config">
      <label>Target Host<br /><input name="target.host" value="${safe(config.target?.host || '')}" /></label><br />
      <label>Target Port<br /><input name="target.port" value="${safe(config.target?.port || '')}" /></label><br />
      <label>Listen Host<br /><input name="listen.host" value="${safe(config.listen?.host || '')}" /></label><br />
      <label>Listen Port<br /><input name="listen.port" value="${safe(config.listen?.port || '')}" /></label><br />
      <label>Auth Mode<br />
        <select name="auth">
          <option value="offline" ${config.auth === 'offline' ? 'selected' : ''}>offline</option>
          <option value="online" ${config.auth === 'online' ? 'selected' : ''}>online</option>
        </select>
      </label><br />
      <label>Command Prefix<br /><input name="commandPrefix" value="${prefix}" /></label><br />
      <label>Welcome Message<br /><input name="welcomeMessage" value="${welcome}" /></label><br />
      <label>ngrok Auth Token<br /><input name="ngrokAuthToken" value="${ngrokToken}" /></label><br />
      <fieldset style="border:1px solid #ccc; padding:8px; border-radius:6px; margin:12px 0;">
        <legend>Microsoft Login (optional)</legend>
        <label>Access Token<br /><input name="microsoft.accessToken" value="${safe(config.microsoft?.accessToken || '')}" /></label><br />
        <label>XUID<br /><input name="microsoft.xuid" value="${safe(config.microsoft?.xuid || '')}" /></label><br />
        <label>Display Name<br /><input name="microsoft.displayName" value="${safe(config.microsoft?.displayName || '')}" /></label><br />
      </fieldset>
      <button type="submit">Save Config</button>
    </form>
  </section>

  <section id="proxy" class="card">
    <h2>Proxy</h2>
    <p>To use the proxy, connect your Minecraft client to the current bind address (UDP). The proxy will reflect your config when restarted.</p>
    <p>Use <strong>${prefix}cmds</strong> in chat to view available commands.</p>
    <form method="post" action="/ngrok/restart">
      <button type="submit">Restart ngrok tunnel</button>
      <p class="small">Use this after changing the ngrok token.</p>
    </form>
  </section>

  <section id="commands" class="card">
    <h2>Custom Commands (JSON)</h2>
    <p class="small">Each item should have <code>name</code>, <code>description</code>, and <code>code</code> (JS code executed on the server side with access to <code>toolbox</code>, <code>client</code>, <code>server</code>, and <code>args</code>).</p>
    <form method="post" action="/commands">
      <textarea name="commands">${safe(JSON.stringify(customCommands, null, 2))}</textarea>
      <button type="submit">Save Custom Commands</button>
    </form>
  </section>

  <section id="credits" class="card">
    <h2>Credits</h2>
    <p>Built by Nexis Proxy.</p>
  </section>
</body>
</html>
`;
}

module.exports = {
  createWebServer,
};
