// Container layout reference: https://github.com/adriank1410/attractor-m4l#build--modify
// Build a frozen Max MIDI Effect from our JSON patch and its Node script.
export function packMidiEffect(name, patch, scriptName, script) {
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

  const footer = chunk('dlst', [
    directoryEntry('JSON', name, patch, 16, 0x11),
    directoryEntry('TEXT', scriptName, script, 16 + patch.length, 0),
  ]);

  return Buffer.concat([
    chunk('ampf', [Buffer.from('mmmm')], 'LE'),
    chunk('meta', [int(7, 'LE')], 'LE'),
    chunk('ptch', [
      Buffer.from('mx@c'), int(16), int(0), int(16 + patch.length + script.length), patch, script, footer,
    ], 'LE'),
  ]);
}
