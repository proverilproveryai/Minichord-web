declare name "webchordus-shimmer";
import("stdfaust.lib");

feedback = hslider("feedback", 0.35, 0, 1, 0.01) : si.smoo;
room(l, r) = re.zita_rev1_stereo(60, 220, 5300, 3.2, 2.1, 96000, l, r);

// The octave shift lives only in the feedback path. Each pass is filtered
// and attenuated to keep the upper registers and the loop gain bounded.
octave = fi.highpass(2, 160) : fi.lowpass(2, 5600)
       : ef.transpose(2048, 1024, 12) : fi.lowpass(2, 6800)
       : *(0.5 * feedback);

process = ((si.bus(2), si.bus(2) :> si.bus(2)) : room) ~ (ro.cross(2) : par(i, 2, octave));
