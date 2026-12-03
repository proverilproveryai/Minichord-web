declare name "webchordus-guitar";
import("stdfaust.lib");

frequency(i) = hslider("frequency%i", 440, 1, 20000, 0.001);
level(i) = hslider("level%i", 0, 0, 2, 0.001);
stamp(i) = hslider("stamp%i", 0, 0, 1048575, 1);
gate(i) = hslider("gate%i", 0, 0, 1, 1);
cut(i) = hslider("cut%i", 0, 0, 1, 1);
brightness(i) = hslider("brightness%i", 3500, 1200, 8000, 1);
ring(i) = hslider("ring%i", 1.8, 0.2, 4, 0.01);
damping(i) = hslider("damping%i", 0.12, 0.025, 0.4, 0.001);
drive(i) = hslider("drive%i", 0, 0, 1, 0.01);

// From the Blade glass voice in Spyro. Restart the feedback on each pluck
// and suppress the old delay contents until the new excitation arrives.
voice(i) = tone * level(i) * release * fade
with {
  pulse = stamp(i) != (stamp(i))';
  pressed = gate(i) > 0;
  period = max(3, min(8191, ma.SR / frequency(i)));
  length = period - 1.5;
  age = ((+(1) : min(16384)) : *(1 - pulse)) ~ _;
  pickTime = age / ma.SR;
  burst = min(1, pickTime / 0.0005) * max(0, 1 - pickTime / 0.004);
  pick = no.noise : fi.lowpass(1, brightness(i)) : *(burst * pressed);
  feedback = min(0.9997, pow(0.001, period / (ma.SR * ring(i))));
  avg(x) = (x + x') * 0.5;
  string = pick : (+ : de.fdelay(8192, length)) ~ (avg : *(feedback * (age >= period)));
  fresh = min(1, max(0, (age - ceil(length)) / max(4, 0.0004 * ma.SR)));
  tone = ma.tanh(string * fresh * (2.1 + 8 * drive(i))) * (0.25 / (1 + 0.5 * drive(i)));
  step = select2(pressed, -1 / (damping(i) * ma.SR), 1);
  release = (+(step) : max(0) : min(1)) ~ _;
  fade = (\(previous).(min(1.0, max(0.0, (1 - cut(i)) + previous - cut(i) / (0.005 * ma.SR))))) ~ _;
};

process = sum(i, 16, voice(i));
