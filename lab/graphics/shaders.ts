export const vertex = /* glsl */ `
attribute vec2 aPoint;
attribute vec2 aLocal;
attribute vec3 aStyle;
uniform vec2 uSize;
varying vec2 vLocal;
varying vec3 vStyle;

void main() {
  vec2 clip = aPoint / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vLocal = aLocal;
  vStyle = aStyle;
}
`;

export const fragment = /* glsl */ `
precision mediump float;
uniform vec3 uInk[3];
varying vec2 vLocal;
varying vec3 vStyle;

// A 4x4 Bayer matrix, aligned to the canvas pixel grid.
float bayer(vec2 point) {
  vec2 low = mod(point, 2.0);
  vec2 high = mod(floor(point * 0.5), 2.0);
  float lower = 2.0 * abs(low.x - low.y) + low.y;
  float upper = 2.0 * abs(high.x - high.y) + high.y;
  return (4.0 * lower + upper + 0.5) / 16.0;
}

void main() {
  if (vStyle.y > 0.5) {
    float distanceFromCenter = dot(vLocal, vLocal);
    if (distanceFromCenter > 1.0) discard;
    if (vStyle.y > 1.5 && distanceFromCenter < 0.82) discard;
  }
  if (vStyle.z < bayer(floor(gl_FragCoord.xy / 2.0))) discard;
  vec3 ink = vStyle.x < 0.5 ? uInk[0] : vStyle.x < 1.5 ? uInk[1] : uInk[2];
  gl_FragColor = vec4(ink, 1.0);
}
`;
