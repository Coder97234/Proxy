const EventEmitter = require('events');
const vm = require('vm');

const PREFIX = '§b[Toolbox] §f';

class Toolbox extends EventEmitter {
  constructor(client, server, config = {}) {
    super();
    this.client = client;
    this.server = server;

    this.config = {
      killauraIntervalMs: 250,
      autoclickIntervalMs: 50,
      reach: 6,
      speedMultiplier: 1.0,
      commandPrefix: '/.',
      welcomeMessage: 'Nexis proxy connected run /.cmds for help',
      customCommands: [],
      ...config,
    };

    this.commandPrefix = this.config.commandPrefix;
    this.welcomeMessage = this.config.welcomeMessage;
    this.customCommands = Array.isArray(this.config.customCommands) ? this.config.customCommands : [];

    this.state = {
      fly: false,
      noclip: false,
      speed: 1.0,
      killaura: false,
      reach: this.config.reach,
      esp: false,
      godmode: false,
      scaffold: false,
      autoclicker: false,
    };

    this.lastPos = null;
    this.nearbyEntities = new Set();

    this._killauraTimer = null;
    this._autoclickTimer = null;

    this._bindClientEvents();

    this._sendClientMessage(this.welcomeMessage);
  }

  dispose() {
    this._stopKillaura();
    this._stopAutoclicker();
  }

  _stopKillaura() {
    if (this._killauraTimer) {
      clearInterval(this._killauraTimer);
      this._killauraTimer = null;
    }
  }

  _stopAutoclicker() {
    if (this._autoclickTimer) {
      clearInterval(this._autoclickTimer);
      this._autoclickTimer = null;
    }
  }

  _startKillaura() {
    this._stopKillaura();
    this._killauraTimer = setInterval(() => this._handleKillaura(), this.config.killauraIntervalMs);
  }

  _startAutoclicker() {
    this._stopAutoclicker();
    this._autoclickTimer = setInterval(() => this._handleAutoclick(), this.config.autoclickIntervalMs);
  }

  _bindClientEvents() {
    // Keep track of entities so killaura can attack them
    this.client.on('packet', (name, packet) => {
      if (name === 'add_player' || name === 'add_entity') {
        if (packet.entityUniqueId != null) {
          this.nearbyEntities.add(packet.entityUniqueId);
        }
      }
      if (name === 'remove_entity') {
        this.nearbyEntities.delete(packet.entityUniqueId);
      }
    });

    // Update position for speed/scaffold/reach
    this.client.on('packet', (name, packet) => {
      if (name === 'move_player' || name === 'move_player' /* sometimes called move_player_pos */) {
        const x = packet.x ?? packet.position?.x;
        const y = packet.y ?? packet.position?.y;
        const z = packet.z ?? packet.position?.z;
        if (x != null && y != null && z != null) {
          this.lastPos = { x, y, z };
        }
      }
    });
  }

  _sendClientMessage(message) {
    if (!this.client || !this.client.queue) return;
    try {
      this.client.queue('text', {
        type: 'chat',
        needs_translation: false,
        message: `${PREFIX}${message}`,
      });
    } catch (err) {
      // ignore
    }
  }

  _executeCustomCommand(name, args) {
    if (!this.customCommands || !Array.isArray(this.customCommands)) return false;
    const entry = this.customCommands.find((c) => c.name?.toLowerCase() === name.toLowerCase());
    if (!entry || !entry.code) return false;

    const sandbox = {
      toolbox: this,
      client: this.client,
      server: this.server,
      args,
      sendMessage: (msg) => this._sendClientMessage(msg),
      console,
      module: {},
      exports: {},
    };

    try {
      vm.createContext(sandbox);
      const script = new vm.Script(entry.code);
      script.runInContext(sandbox, { timeout: 2000 });
      return true;
    } catch (err) {
      this._sendClientMessage(`Custom cmd error: ${err.message}`);
      return false;
    }
  }

  _applyFly(packet) {
    const isFlying = this.state.fly;
    if (isFlying) {
      // Ensure server sees player can fly
      packet.flags = packet.flags || {};
      packet.flags.can_fly = true;
      packet.flags.flying = true;
    }
    return packet;
  }

  _applyNoClip(name) {
    // Drop any server packet that would re-enable collisions
    if (!this.state.noclip) {
      return true;
    }
    if (name === 'player_collision' || name === 'move_player' || name === 'player_auth_input') {
      // If we want to disable collision, dropping collision packets is the easiest route.
      return false;
    }
    return true;
  }

  _applySpeed(packet) {
    if (!this.state.speed || this.state.speed === 1) return packet;
    if (!this.lastPos) return packet;

    const x = packet.x ?? packet.position?.x;
    const y = packet.y ?? packet.position?.y;
    const z = packet.z ?? packet.position?.z;
    if (x == null || y == null || z == null) return packet;

    const dx = x - this.lastPos.x;
    const dy = y - this.lastPos.y;
    const dz = z - this.lastPos.z;
    const scale = this.state.speed;

    const newX = this.lastPos.x + dx * scale;
    const newY = this.lastPos.y + dy * scale;
    const newZ = this.lastPos.z + dz * scale;

    if ('x' in packet) packet.x = newX;
    if ('y' in packet) packet.y = newY;
    if ('z' in packet) packet.z = newZ;
    if (packet.position) {
      packet.position.x = newX;
      packet.position.y = newY;
      packet.position.z = newZ;
    }
    return packet;
  }

  _applyReach(packet) {
    if (!this.state.reach || this.state.reach <= 0) return packet;
    if (packet?.actionType === 1 || packet?.actionType === 3) {
      // Spoof player position to extend reach
      if (this.lastPos) {
        packet.x = this.lastPos.x + this.state.reach;
        packet.y = this.lastPos.y;
        packet.z = this.lastPos.z;
      }
    }
    return packet;
  }

  _applyGodmode(name) {
    if (!this.state.godmode) return true;
    if (name === 'take_damage' || name === 'entity_event') {
      return false;
    }
    return true;
  }

  _applyESP(name, packet) {
    if (!this.state.esp) return packet;
    if (name === 'entity_metadata' && Array.isArray(packet.metadata)) {
      packet.metadata = packet.metadata.map((meta) => {
        if (meta.key === 15 || meta.key === 'flags') {
          // Set glowing bit
          const flags = typeof meta.value === 'number' ? meta.value : 0;
          return { ...meta, value: flags | 0x40 };
        }
        return meta;
      });
    }
    return packet;
  }

  _handleScaffold(pos) {
    if (!this.state.scaffold || !this.lastPos) return;

    const blockPos = {
      x: Math.floor(this.lastPos.x),
      y: Math.floor(this.lastPos.y) - 1,
      z: Math.floor(this.lastPos.z),
    };

    this.server.queue('player_place_block', {
      hand: 0,
      block_position: blockPos,
      face: 1,
      cursor_position: { x: 0.5, y: 1.0, z: 0.5 },
      inside_block: false,
    });
  }

  _handleAutoclick() {
    if (!this.state.autoclicker) return;
    // send ATTACK transaction to server
    this.server.queue('inventory_transaction', {
      transaction_type: 'use_item',
      actions: [],
      legacy_request_id: 0,
      runtime_entity_id: 0,
    });
  }

  _handleKillaura() {
    if (!this.state.killaura || this.nearbyEntities.size === 0) return;
    for (const entityId of this.nearbyEntities) {
      this.server.queue('inventory_transaction', {
        transaction_type: 'use_item',
        actions: [],
        legacy_request_id: 0,
        runtime_entity_id: entityId,
      });
    }
  }

  onClientPacket(name, packet) {
    if (name === 'text' && packet && typeof packet.message === 'string') {
      const msg = packet.message.trim();
      const prefix = this.commandPrefix || './';
      let cmd = null;

      if (msg.startsWith(prefix)) {
        cmd = msg.slice(prefix.length).trim();
      } else if (msg.startsWith('.') && !msg.startsWith('./')) {
        // backward compatibility for old prefix
        cmd = msg.slice(1).trim();
      }

      if (cmd) {
        this._handleCommand(cmd);
        return false;
      }
    }

    if (name === 'move_player') {
      this._handleScaffold(packet);
    }

    if (name === 'inventory_transaction') {
      this._applyReach(packet);
    }

    if (name === 'adventure_settings') {
      if (this.state.fly) {
        packet.flags = packet.flags || {};
        packet.flags.can_fly = true;
        packet.flags.flying = true;
      }
    }

    if (name === 'player_auth_input') {
      if (this.state.fly) {
        // Ensure the server thinks we are flying
        packet.flags = packet.flags || {};
        packet.flags.flying = true;
      }
    }

    if (name === 'move_player') {
      if (this.state.speed && this.state.speed !== 1) {
        this._applySpeed(packet);
      }
    }

    return true;
  }

  onServerPacket(name, packet) {
    if (name === 'text' && packet && typeof packet.message === 'string') {
      // Forward chat but keep our prefix formatting
    }

    if (!this._applyGodmode(name)) return false;
    if (!this._applyNoClip(name)) return false;

    if (name === 'entity_metadata') {
      this._applyESP(name, packet);
    }

    if (name === 'player_abilities') {
      if (this.state.fly) {
        packet.flags = packet.flags || {};
        packet.flags.can_fly = true;
        packet.flags.flying = true;
      }
    }

    return true;
  }

  _handleCommand(cmd) {
    const [name, ...args] = cmd.split(' ');
    const arg = args.join(' ').trim();

    switch (name.toLowerCase()) {
      case 'help':
        this._sendClientMessage(`Commands: ${this.commandPrefix}cmds ${this.commandPrefix}fly ${this.commandPrefix}noclip ${this.commandPrefix}speed <value> ${this.commandPrefix}killaura ${this.commandPrefix}reach <value> ${this.commandPrefix}esp ${this.commandPrefix}godmode ${this.commandPrefix}scaffold ${this.commandPrefix}autoclicker`);
        break;
      case 'cmds': {
        const builtIns = ['help', 'fly', 'noclip', 'speed', 'killaura', 'reach', 'esp', 'godmode', 'scaffold', 'autoclicker'];
        const custom = (this.customCommands || []).map((c) => c.name).filter(Boolean);
        const list = [...builtIns, ...custom].map((n) => `${this.commandPrefix}${n}`).join(' ');
        this._sendClientMessage(`Commands: ${list}`);
        break;
      }
      case 'fly':
        this.state.fly = !this.state.fly;
        this._sendClientMessage(`Fly ${this.state.fly ? 'enabled' : 'disabled'}`);
        break;
      case 'noclip':
        this.state.noclip = !this.state.noclip;
        this._sendClientMessage(`NoClip ${this.state.noclip ? 'enabled' : 'disabled'}`);
        break;
      case 'speed':
        {
          const v = parseFloat(arg);
          if (!Number.isFinite(v) || v <= 0) {
            this._sendClientMessage('Speed requires a positive number (e.g. .speed 2)');
            break;
          }
          this.state.speed = v;
          this._sendClientMessage(`Speed multiplier set to ${v}`);
        }
        break;
      case 'killaura':
        this.state.killaura = !this.state.killaura;
        this._sendClientMessage(`KillAura ${this.state.killaura ? 'enabled' : 'disabled'}`);
        if (this.state.killaura) {
          this._startKillaura();
        } else {
          this._stopKillaura();
        }
        break;
      case 'reach':
        {
          const v = parseFloat(arg);
          if (!Number.isFinite(v) || v < 0) {
            this._sendClientMessage('Reach requires a non-negative number (e.g. .reach 6)');
            break;
          }
          this.state.reach = v;
          this._sendClientMessage(`Reach set to ${v}`);
        }
        break;
      case 'esp':
        this.state.esp = !this.state.esp;
        this._sendClientMessage(`ESP ${this.state.esp ? 'enabled' : 'disabled'}`);
        break;
      case 'godmode':
        this.state.godmode = !this.state.godmode;
        this._sendClientMessage(`Godmode ${this.state.godmode ? 'enabled' : 'disabled'}`);
        break;
      case 'scaffold':
        this.state.scaffold = !this.state.scaffold;
        this._sendClientMessage(`Scaffold ${this.state.scaffold ? 'enabled' : 'disabled'}`);
        break;
      case 'autoclicker':
        this.state.autoclicker = !this.state.autoclicker;
        this._sendClientMessage(`Autoclicker ${this.state.autoclicker ? 'enabled' : 'disabled'}`);
        if (this.state.autoclicker) {
          this._startAutoclicker();
        } else {
          this._stopAutoclicker();
        }
        break;
      default:
        if (this._executeCustomCommand(name, args)) {
          break;
        }
        this._sendClientMessage(`Unknown command: ${this.commandPrefix}${name} (type ${this.commandPrefix}help)`);
        break;
    }
  }
}

module.exports = Toolbox;
