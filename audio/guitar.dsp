declare name "webchordus-guitar";
import("stdfaust.lib");
voiceControls = library("voice.lib");

frequency(i) = hslider("frequency%i", 440, 1, 20000, 0.001);
level(i) = hslider("level%i", 0, 0, 2, 0.001);
stamp(i) = hslider("stamp%i", 0, 0, 1048575, 1);
gate(i) = hslider("gate%i", 0, 0, 1, 1);
cut(i) = hslider("cut%i", 0, 0, 1, 1);

// Detuned, band-limited oscillators from the Coil idea. The shared guitar
// preamp and cabinet are downstream of polyphony and module routing.
voice(i) = tone * level(i) * voiceControls.adsr(i, pressed, reset) * voiceControls.fade(cut(i))
with {
  reset = stamp(i) != (stamp(i))';
  pressed = gate(i) > 0;
  f = frequency(i) * voiceControls.pitchRatio * voiceControls.vibratoRatio(i);
  saws = os.sawN(3, f * 0.997) + os.sawN(3, f * 1.003);
  tone = (saws * 0.38 + os.osc(f) * 0.24) : fi.lowpass(1, 5200) : *(0.14);
};

process = sum(i, 16, voice(i));
