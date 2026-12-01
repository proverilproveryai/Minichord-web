const dev = 'minichord-web-harp';
export const scriptName = 'minichord-wifi-node.js';
export const deviceName = 'Minichord Wi-Fi.amxd';

export function devicePatch() {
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

  ui('title', 'comment', 'Minichord Wi-Fi', [8, 6, 250, 22], { fontsize: 15 });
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
  ui('start', 'message', 'start', [272, 34, 45, 22]);
  ui('stop', 'message', 'stop', [323, 34, 45, 22]);
  ui('status', 'comment', 'Choose track role', [8, 58, 492, 21]);
  ui('url', 'textedit', '', [8, 82, 495, 63], { keymode: 1, wordwrap: 1 });
  ui('hint', 'comment', 'Open a listed address on the iPad. Set the other track to Harp / Receiver.', [8, 147, 495, 19]);
  obj('node', 'node.script ' + scriptName + ' @autostart 1 @restart 0');
  obj('route-node', 'route note url status server heartbeat');
  obj('parts', 'route chord harp');
  obj('forward', 'send ' + dev);
  obj('follower', 'receive ' + dev);
  obj('select-notes', 'selector 2 1');
  obj('control', 'route flush');
  obj('pair', 'unpack 0 0');
  obj('flush', 'flush');
  obj('encode', 'noteout 1');
  obj('midi-in', 'midiin');
  obj('midi-out', 'midiout');
  obj('role-trigger', 't i b');
  obj('role-source', '+ 1');
  obj('role-server', '== 0');
  obj('role-stop', 'sel 1');
  obj('server-controls', 'gate 1 1');
  box('stop-server', 'message', 'stop harp');
  obj('set-url', 'prepend set');
  obj('set-status', 'prepend set');
  obj('watchdog', 'delay 1800');
  obj('reset-watchdog', 't b b');
  obj('stopped', 'sel 0');
  box('stop-poll', 'message', '0');
  box('cancel-watchdog', 'message', 'stop');
  obj('lost', 't b b b b');
  box('flush-follower', 'message', 'flush');
  box('lost-status', 'message', 'set Receiver stopped or unavailable');
  box('empty-url', 'message', 'set');
  obj('device', 'live.thisdevice');
  obj('song-path', 'live.path live_set');
  obj('song', 'live.object');
  obj('poll', 'qmetro 100');
  box('read', 'message', 'get tempo, get is_playing, get current_song_time');
  obj('live-fields', 'route current_song_time tempo is_playing');
  obj('transport', 'pack 0. 120. 0');
  obj('send-transport', 'prepend transport');

  wire('start', 'server-controls', { inlet: 1 });
  wire('stop', 'server-controls', { inlet: 1 });
  wire('server-controls', 'node');
  wire('stop-server', 'node');
  wire('role', 'role-trigger');
  wire('role-trigger', 'flush', { outlet: 1 });
  wire('role-trigger', 'role-source', { order: 0 });
  wire('role-trigger', 'role-server', { order: 1 });
  wire('role-trigger', 'role-stop', { order: 2 });
  wire('role-source', 'select-notes');
  wire('role-server', 'server-controls');
  wire('role-stop', 'stop-server');
  wire('node', 'route-node');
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
  wire('route-node', 'set-status', { outlet: 2 });
  wire('set-status', 'status');
  wire('route-node', 'poll', { outlet: 3 });
  wire('route-node', 'stopped', { outlet: 3 });
  wire('stopped', 'cancel-watchdog');
  wire('route-node', 'reset-watchdog', { outlet: 4 });
  wire('reset-watchdog', 'cancel-watchdog', { outlet: 1 });
  wire('cancel-watchdog', 'watchdog');
  wire('reset-watchdog', 'watchdog');
  wire('watchdog', 'lost');
  wire('watchdog', 'stop-poll');
  wire('stop-poll', 'poll');
  wire('lost', 'flush', { outlet: 3 });
  wire('lost', 'flush-follower', { outlet: 2 });
  wire('flush-follower', 'forward');
  wire('lost', 'lost-status', { outlet: 1 });
  wire('lost-status', 'status');
  wire('lost', 'empty-url');
  wire('empty-url', 'url');
  wire('device', 'song-path');
  wire('song-path', 'song', { inlet: 1 });
  wire('poll', 'read');
  wire('read', 'song');
  wire('song', 'live-fields');
  for (let field = 0; field < 3; field++) wire('live-fields', 'transport', { outlet: field, inlet: field });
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
    dependency_cache: [{ name: scriptName, type: 'TEXT', implicit: 1 }],
    autosave: 0,
  } };
}
