declare name "minichord";
import("stdfaust.lib");
voiceControls = library("voice.lib");

frequency(i) = hslider("frequency%i", 440, 1, 20000, 0.001);
level(i) = hslider("level%i", 0, 0, 2, 0.001);
harp(i) = hslider("harp%i", 0, 0, 1, 1);
stamp(i) = hslider("stamp%i", 0, 0, 1048575, 1);
gate(i) = hslider("gate%i", 0, 0, 1, 1);
cut(i) = hslider("cut%i", 0, 0, 1, 1);
oscShape(i) = hslider("waveform%i", 0, 0, 2, 1);

wrap(x) = x - floor(x);

// A new stamp resets phase and attack even when a voice is reused.
voice(i) = wave * peak * voiceControls.adsr(i, pressed, reset) * level(i) * voiceControls.fade(cut(i))
with {
  useSine = select2(oscShape(i) == 0, oscShape(i) == 1, harp(i));
  peak = select2(harp(i), 0.11, 0.22);
  reset = stamp(i) != (stamp(i))';
  pressed = gate(i) > 0;
  phase = (+(frequency(i) * voiceControls.pitchRatio * voiceControls.vibratoRatio(i) / ma.SR) : wrap : *(1 - reset)) ~ _;
  sine = sin(2 * ma.PI * phase);
  triangle = 1 - 4 * abs(wrap(phase + 0.25) - 0.5);
  wave = select2(useSine, triangle, sine);
};

process = sum(i, 16, voice(i));
