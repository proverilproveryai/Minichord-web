declare name "webchordus-vintage-poly";
import("stdfaust.lib");
voiceControls = library("voice.lib");

frequency(i) = hslider("frequency%i", 440, 1, 20000, 0.001);
level(i) = hslider("level%i", 0, 0, 2, 0.001);
stamp(i) = hslider("stamp%i", 0, 0, 1048575, 1);
gate(i) = hslider("gate%i", 0, 0, 1, 1);
cut(i) = hslider("cut%i", 0, 0, 1, 1);
pwm(i) = hslider("pwm%i", 0.40, 0, 1, 0.01);
sub(i) = hslider("sub%i", 0.22, 0, 1, 0.01);

voice(i) = tone * level(i) * voiceControls.adsr(i, pressed, reset) * voiceControls.fade(cut(i))
with {
  reset = stamp(i) != (stamp(i))';
  pressed = gate(i) > 0;
  f = min(ma.SR * 0.45, frequency(i) * voiceControls.pitchRatio);
  width = 0.5 + 0.23 * pwm(i) * os.osc(0.35);
  main = 0.55 * os.sawN(3, f) + 0.45 * os.pulsetrainN(3, f, width);
  low = sub(i) * os.pulsetrainN(3, f / 2, 0.5);
  tone = (main + low) : fi.lowpass(2, 4200) : *(0.11);
};

process = sum(i, 16, voice(i));
