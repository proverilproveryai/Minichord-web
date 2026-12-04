const dev = 'minichord-web-harp';
export const controlName = 'webchordus-wifi-control.js';
export const deviceName = 'webchordus Wi-Fi.amxd';

export function devicePatch(receiverCode) {
  const boxes = [];
  const lines = [];
  const ids = new Map();
  function box(id, maxclass, text, props = {}, placement) {
    const index = boxes.length;
    ids.set(id, 'obj-' + (index + 1));
    const patching_rect = placement ?? [20 + index % 4 * 235, 190 + Math.floor(index / 4) * 28, 225, 22];
    boxes.push({ box: { id: ids.get(id), maxclass, patching_rect, text, ...props } });
  }
  function ui(id, maxclass, text, placement, props = {}) {
    box(id, maxclass, text, { presentation: 1, presentation_rect: placement, ...props }, placement);
  }
  function obj(id, text) {
    box(id, 'newobj', text);
  }
  function wire(from, to, { outlet = 0, inlet = 0, order } = {}) {
    lines.push({ patchline: { source: [ids.get(from), outlet], destination: [ids.get(to), inlet], order } });
  }

  ui('title', 'comment', 'webchordus Wi-Fi', [8, 6, 250, 22], { fontsize: 15 });
  ui('role', 'live.tab', undefined, [8, 34, 252, 22], {
    varname: 'track_role',
    parameter_enable: 1,
    saved_attribute_attributes: { valueof: {
      parameter_enum: ['Chords / Server', 'Harp / Receiver'],
      parameter_initial: [0],
      parameter_initial_enable: 1,
      parameter_longname: 'Track role',
      parameter_shortname: 'Role',
      parameter_mmax: 1,
      parameter_type: 2,
      parameter_invisible: 1,
      parameter_unitstyle: 9,
    } },
  });
  ui('start', 'live.text', 'Start', [272, 34, 45, 22], { mode: 0, parameter_enable: 0 });
  ui('stop', 'live.text', 'Stop', [323, 34, 45, 22], { mode: 0, parameter_enable: 0 });
  ui('allow', 'live.text', 'Allow', [374, 34, 45, 22], { mode: 0, parameter_enable: 0 });
  ui('reset-pairing', 'live.text', 'Reset pairing', [424, 34, 78, 22], { mode: 0, parameter_enable: 0 });
  ui('status', 'comment', 'Press Start to open a Wi-Fi session', [8, 58, 492, 21]);
  ui('address-status', 'comment', '', [8, 80, 495, 20]);
  ui('url', 'textedit', '', [8, 102, 495, 43], { keymode: 1, wordwrap: 1 });
  ui('hint', 'comment', 'On iPad, open the address in Chrome and add it to Home Screen.', [8, 147, 495, 19]);
  box('node', 'node.codebox', undefined, {
    code: receiverCode,
    numinlets: 1,
    numoutlets: 2,
    outlettype: ['', ''],
    saved_object_attributes: { autostart: 0, restart: 0, watch: 0 },
  });
  obj('controller', 'js ' + controlName);
  obj('route-node', 'route note url server heartbeat address');
  obj('lifecycle', 'prepend lifecycle');
  obj('diagnostics', 'print webchordus_WiFi');
  box('start-command', 'message', 'start');
  box('stop-command', 'message', 'stop');
  box('allow-command', 'message', 'allow');
  box('reset-pairing-command', 'message', 'reset_pairing');
  obj('set-role', 'prepend role');
  obj('server-state', 'prepend server');
  obj('parts', 'route chord harp');
  obj('forward', 'send ' + dev);
  obj('follower', 'receive ' + dev);
  obj('select-notes', 'switch 2 1');
  obj('control', 'route flush');
  obj('pair', 'unpack 0 0');
  obj('flush', 'flush');
  obj('encode', 'noteout 1');
  obj('midi-in', 'midiin');
  obj('midi-out', 'midiout');
  obj('role-trigger', 't i b');
  obj('role-source', '+ 1');
  obj('set-url', 'prepend set');
  obj('set-address-status', 'prepend set');
  obj('watchdog', 'delay 1800');
  obj('reset-watchdog', 't b b');
  box('stop-poll', 'message', '0');
  box('cancel-watchdog', 'message', 'stop');
  box('lost', 'message', 'lost');
  obj('cleanup', 't i b b b');
  obj('flush-session', 'sel 1');
  box('flush-follower', 'message', 'flush');
  box('empty-url', 'message', 'set');
  obj('device', 'live.thisdevice');
  obj('song-path', 'live.path live_set');
  obj('song', 'live.object');
  obj('poll', 'qmetro 100');
  box('read', 'message', 'get tempo, get is_playing, get loop, get loop_start, get loop_length, get current_song_time');
  obj('live-fields', 'route current_song_time tempo is_playing loop loop_start loop_length');
  obj('poll-order', 't b b');
  obj('live-meter', 'transport');
  obj('signature', 'unpack 0 0');
  obj('transport', 'pack 0. 120. 0 0 0 0 0. 0. 0 0. 0.');
  obj('send-transport', 'prepend transport');

  wire('start', 'start-command');
  wire('stop', 'stop-command');
  wire('allow', 'allow-command');
  wire('reset-pairing', 'reset-pairing-command');
  wire('start-command', 'controller');
  wire('stop-command', 'controller');
  wire('allow-command', 'controller');
  wire('reset-pairing-command', 'controller');
  wire('controller', 'node');
  wire('controller', 'status', { outlet: 1 });
  wire('controller', 'cleanup', { outlet: 2 });
  wire('role', 'role-trigger');
  wire('role-trigger', 'flush', { outlet: 1 });
  wire('role-trigger', 'role-source', { order: 0 });
  wire('role-trigger', 'set-role', { order: 1 });
  wire('role-source', 'select-notes');
  wire('set-role', 'controller');
  wire('node', 'route-node');
  wire('node', 'lifecycle', { outlet: 1, order: 0 });
  wire('node', 'diagnostics', { outlet: 1, order: 1 });
  wire('lifecycle', 'controller');
  wire('route-node', 'parts');
  wire('parts', 'select-notes', { inlet: 1 });
  wire('parts', 'forward', { outlet: 1 });
  wire('follower', 'select-notes', { inlet: 2 });
  wire('select-notes', 'control');
  wire('control', 'flush');
  wire('control', 'pair', { outlet: 1 });
  wire('pair', 'flush');
  wire('pair', 'flush', { outlet: 1, inlet: 1 });
  wire('flush', 'encode');
  wire('flush', 'encode', { outlet: 1, inlet: 1 });
  wire('midi-in', 'midi-out');
  wire('route-node', 'set-url', { outlet: 1 });
  wire('set-url', 'url');
  wire('route-node', 'server-state', { outlet: 2, order: 0 });
  wire('route-node', 'poll', { outlet: 2, order: 1 });
  wire('server-state', 'controller');
  wire('route-node', 'reset-watchdog', { outlet: 3 });
  wire('route-node', 'set-address-status', { outlet: 4 });
  wire('set-address-status', 'address-status');
  wire('route-node', 'controller', { outlet: 5 });
  wire('reset-watchdog', 'cancel-watchdog', { outlet: 1 });
  wire('cancel-watchdog', 'watchdog');
  wire('reset-watchdog', 'watchdog');
  wire('watchdog', 'lost');
  wire('lost', 'controller');
  wire('cleanup', 'stop-poll', { outlet: 3 });
  wire('cleanup', 'cancel-watchdog', { outlet: 2 });
  wire('cleanup', 'empty-url', { outlet: 1 });
  wire('cleanup', 'flush-session');
  wire('stop-poll', 'poll');
  wire('flush-session', 'flush');
  wire('flush-session', 'flush-follower');
  wire('flush-follower', 'forward');
  wire('empty-url', 'url');
  wire('empty-url', 'address-status');
  wire('device', 'song-path');
  wire('song-path', 'song', { inlet: 1 });
  wire('poll', 'poll-order');
  wire('poll-order', 'live-meter', { outlet: 1 });
  wire('poll-order', 'read');
  wire('read', 'song');
  wire('song', 'live-fields');
  for (let field = 0; field < 3; field++) wire('live-fields', 'transport', { outlet: field, inlet: field });
  wire('live-meter', 'signature', { outlet: 5 });
  wire('signature', 'transport', { inlet: 3 });
  wire('signature', 'transport', { outlet: 1, inlet: 4 });
  wire('live-meter', 'transport', { outlet: 1, inlet: 5 });
  wire('live-meter', 'transport', { outlet: 2, inlet: 6 });
  wire('live-meter', 'transport', { outlet: 3, inlet: 7 });
  wire('live-fields', 'transport', { outlet: 3, inlet: 8 });
  wire('live-fields', 'transport', { outlet: 4, inlet: 9 });
  wire('live-fields', 'transport', { outlet: 5, inlet: 10 });
  wire('transport', 'send-transport');
  wire('send-transport', 'node');

  return { patcher: {
    fileversion: 1,
    appversion: { major: 9, minor: 0, revision: 0, architecture: 'x64', modernui: 1 },
    classnamespace: 'box',
    rect: [100, 100, 980, 600],
    openinpresentation: 1,
    devicewidth: 511,
    boxes,
    lines,
    parameters: { [ids.get('role')]: ['Track role', 'Role', 0] },
    dependency_cache: [{ name: controlName, type: 'TEXT', implicit: 1 }],
    autosave: 0,
  } };
}
