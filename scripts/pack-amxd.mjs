// Container layout reference: https://github.com/adriank1410/attractor-m4l#build--modify
// Build a frozen Max MIDI Effect from a JSON patch and its JavaScript files.
export function packMidiEffect(name, patch, scripts) {
  function int(value, endianness = 'BE') {
    const out = Buffer.alloc(4);
    out['writeUInt32' + endianness](value);
    return out;
  }

  function chunk(tag, buffers, endianness = 'BE') {
    const body = Buffer.concat(buffers);
    return Buffer.concat([Buffer.from(tag), int(body.length + (endianness === 'BE' ? 8 : 0), endianness), body]);
  }

  function directoryEntry(type, filename, data, offset, flag) {
    const paddedName = Buffer.alloc(Math.ceil((Buffer.byteLength(filename) + 1) / 4) * 4);
    paddedName.write(filename);
    return chunk('dire', [
      chunk('type', [Buffer.from(type)]),
      chunk('fnam', [paddedName]),
      chunk('sz32', [int(data.length)]),
      chunk('of32', [int(offset)]),
      chunk('vers', [int(0)]),
      chunk('flag', [int(flag)]),
      chunk('mdat', [int(2082844800 + Math.floor(Date.now() / 1000))]),
    ]);
  }

  let offset = 16 + patch.length;
  const entries = [directoryEntry('JSON', name, patch, 16, 0x11)];
  for (const [filename, script] of scripts) {
    entries.push(directoryEntry('TEXT', filename, script, offset, 0));
    offset += script.length;
  }
  const footer = chunk('dlst', entries);

  return Buffer.concat([
    chunk('ampf', [Buffer.from('mmmm')], 'LE'),
    chunk('meta', [int(7, 'LE')], 'LE'),
    chunk('ptch', [
      Buffer.from('mx@c'), int(16), int(0), int(offset), patch, ...scripts.map(([, script]) => script), footer,
    ], 'LE'),
  ]);
}
