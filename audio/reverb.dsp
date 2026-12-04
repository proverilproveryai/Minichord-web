declare name "webchordus-reverb";
import("stdfaust.lib");

tail = hslider("tail", 1.8, 0.5, 6, 0.01) : si.smooth((ba.time > 0) * ba.tau2pole(0.1)) : max(0.5);

room(l, r) = re.zita_rev1_stereo(60, 200, 6000, tail, tail * 0.7, 96000, l, r);

process = room;
