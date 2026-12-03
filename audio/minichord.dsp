declare name "minichord";
import("stdfaust.lib");

frequency(i) = hslider("frequency%i", 440, 1, 20000, 0.001);
level(i) = hslider("level%i", 0, 0, 2, 0.001);
harp(i) = hslider("harp%i", 0, 0, 1, 1);
fast(i) = hslider("fast%i", 0, 0, 1, 1);
stamp(i) = hslider("stamp%i", 0, 0, 1048575, 1);
gate(i) = hslider("gate%i", 0, 0, 1, 1);
cut(i) = hslider("cut%i", 0, 0, 1, 1);
oscShape(i) = hslider("waveform%i", 0, 0, 2, 1);
attackScale(i) = hslider("attackScale%i", 1, 0.2, 4, 0.01);
decayScale(i) = hslider("decayScale%i", 1, 0.25, 4, 0.01);
sustainScale(i) = hslider("sustainScale%i", 1, 0, 4, 0.01);
releaseScale(i) = hslider("releaseScale%i", 1, 0.2, 4, 0.01);

wrap(x) = x - floor(x);

// A new stamp resets phase and attack even when a held voice is reused.
voice(i) = wave * envelope * level(i) * fade
with {
  isHarp = select2(oscShape(i) == 0, oscShape(i) == 2, harp(i));
  pulse = stamp(i) != (stamp(i))';
  pressed = gate(i) > 0;
  phase = (+(frequency(i) / ma.SR) : wrap : *(1 - pulse)) ~ _;
  sine = sin(2 * ma.PI * phase);
  triangle = 1 - 4 * abs(wrap(phase + 0.25) - 0.5);
  wave = select2(isHarp, triangle, sine);

  age = (+(1) : *((1 - pulse) * pressed)) ~ _;
  seconds = age / ma.SR;
  attack = select2(isHarp, 0.045, 0.007) * attackScale(i);
  peak = select2(isHarp, 0.11, 0.22);
  sustain = min(peak, select2(isHarp, peak, 0.045) * sustainScale(i));
  decay = sustain + (peak - sustain) * exp(max(0, seconds - attack) / (-0.16 * decayScale(i)));
  held = min(1, seconds / attack) * decay;
  release = select2(fast(i), 0.025, 0.008) * releaseScale(i);
  releasePole = exp(-1 / (release * ma.SR));
  envelope = +(pressed * held) ~ *((1 - pressed) * releasePole);
  fade = (\(previous).(min(1.0, max(0.0, (1 - cut(i)) + previous - cut(i) / (0.005 * ma.SR))))) ~ _;
};

process = sum(i, 16, voice(i));
