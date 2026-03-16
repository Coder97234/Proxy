const ngrok = require('ngrok');

let currentUrl = null;

async function start(listenPort, authToken) {
  try {
    const opts = { proto: 'tcp', addr: listenPort };
    if (authToken) opts.authtoken = authToken;
    const url = await ngrok.connect(opts);
    currentUrl = url;
    // Example url: tcp://0.tcp.ngrok.io:12345
    const match = String(url).match(/tcp:\/\/(.+):(\d+)/);
    if (!match) return null;
    const host = match[1];
    const port = parseInt(match[2], 10);
    console.log(`ngrok tunnel established: ${url}`);
    return { url, host, port };
  } catch (err) {
    console.warn('ngrok error:', err.message || err);
    return null;
  }
}

async function stop() {
  try {
    if (currentUrl) {
      await ngrok.disconnect(currentUrl);
      currentUrl = null;
    }
    await ngrok.kill();
  } catch (err) {
    // ignore
  }
}

module.exports = { start, stop };
