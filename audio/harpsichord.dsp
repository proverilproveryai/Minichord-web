declare name "webchordus-harpsichord";
import("stdfaust.lib");
voiceControls = library("voice.lib");

frequency(i) = hslider("frequency%i", 440, 1, 20000, 0.001);
level(i) = hslider("level%i", 0, 0, 2, 0.001);
stamp(i) = hslider("stamp%i", 0, 0, 1048575, 1);
gate(i) = hslider("gate%i", 0, 0, 1, 1);
cut(i) = hslider("cut%i", 0, 0, 1, 1);
octaveRegister(i) = hslider("octaveRegister%i", 0.3, 0, 1, 0.01);
pluck(i) = hslider("pluck%i", 0.45, 0, 1, 0.01);

string(f, position, reset, age, t60) = excitation : (+ : de.fdelay(8192, length)) ~ loop : *(fresh)
with {
  period = max(4.0, min(8191.0, ma.SR / f));
  length = period - 1.5; // Unit feedback delay plus the half sample from the bridge average.
  pick = max(0.0, 1 - age / (0.0007 * ma.SR));
  // Subtract the reflection from the near end. Its travel time sets
  // the comb of harmonics excited by the plectrum's position.
  excitation = pick - (pick : de.fdelay(4096, max(1.0, position * period)));
  loss = pow(0.001, period / (t60 * ma.SR));
  loop(x) = (x + x') * 0.5 * loss * (age >= period) * (1 - reset);
  fresh = min(1.0, max(0.0, (age - ceil(length) + 1) / 5));
};

voice(i) = (strings + click) * level(i) * voiceControls.adsr(i, pressed, reset) * voiceControls.fade(cut(i))
with {
  reset = stamp(i) != (stamp(i))';
  pressed = gate(i) > 0;
  age = (+(1) : min(8192) : *(1 - reset)) ~ _;
  f = min(ma.SR / 10, frequency(i) * voiceControls.pitchRatio);
  position = 0.26 - 0.20 * pluck(i);
  principal = string(f, position, reset, age, 2.4);
  octave = string(2 * f, 0.8 * position, reset, age, 1.45);
  strings = 0.29 * (principal + 0.8 * octaveRegister(i) * octave);
  click = no.noise : fi.highpass(1, 3100) : *(0.035 * max(0.0, 1 - age / (0.003 * ma.SR)));
};

soundboard(x) = 0.65 * x + 0.18 * mode(260, 3) + 0.24 * mode(520, 4)
  + 0.20 * mode(980, 4) + 0.14 * mode(1820, 3)
with {
  mode(f, q) = x : fi.resonbp(f, q, 1);
};

process = sum(i, 16, voice(i)) : fi.highpass(1, 55) : soundboard : fi.lowpass(2, 10000);
