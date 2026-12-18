// Published OptiTrack camera body dimensions (width, height, depth in mm) and simplified CAD body parts.
// Source URLs:
// - OptiTrack "PrimeX Family Spec Sheet 06.25" & "Flex Family Spec Sheet 06.25" (technical drawings pages)
// - PrimeX 13 / 13W: https://optitrack.com/cameras/primex-13/ (68.58 x 68.58 x 54.59 mm)
// - PrimeX 22: https://optitrack.com/cameras/primex-22/ (126 x 126 x 106.5 mm)
// - PrimeX 41 / 41W: 132 mm overall depth from 06.25 spec sheet table (drawing 131.9 mm); website listed 149.9 mm (https://optitrack.com/cameras/primex-41/)
// - PrimeX 120 / 120W: https://optitrack.com/cameras/primex-120/ (168 x 168 x 161.68 mm)
// - PrimeX 260 / 260W: not in 06.25 spec sheet; website values (https://optitrack.com/cameras/primex-260/, 168 x 168 x 144.75 mm), parts omitted
// - Flex 3: https://optitrack.com/cameras/flex-3/ (45.2 x 74.7 x 36.6 mm; lens ring dia 48.4 mm)
// - Flex 13: https://optitrack.com/cameras/flex-13/ (53.8 x 81.0 x 42.5 mm; lens ring dia 53.7 mm)
// Models without published body dimensions (e.g. "custom") return null.
export const BODY_FRAME = 'origin on the optical axis at the back face of the camera (mount side), mm; +f forward along the optical axis, +r to the camera right, +u up; camplan camera (x, y, z) is this origin';

const X13_BODY = {
  w: 69, h: 69, d: 55, optical_axis_up_mm: 0, body_frame: BODY_FRAME,
  parts: [
    { type: 'box', w: 68.58, h: 68.58, d: 54.59, f0: 0, u_off: 0 },
    { type: 'cyl', dia: 40, len: 2, f0: 54.59, approx: true }
  ]
};
const X22_BODY = {
  w: 126, h: 126, d: 106, optical_axis_up_mm: 0, body_frame: BODY_FRAME,
  parts: [
    { type: 'box', w: 100, h: 100, d: 92.5, f0: 0, u_off: 0, approx: true },
    { type: 'box', w: 126, h: 126, d: 14, f0: 92.5, u_off: 0 },
    { type: 'cyl', dia: 70, len: 2, f0: 106.5, approx: true }
  ]
};
const X41_BODY = {
  w: 126, h: 126, d: 132, optical_axis_up_mm: 0, body_frame: BODY_FRAME,
  parts: [
    { type: 'box', w: 100, h: 100, d: 117.9, f0: 0, u_off: 0, approx: true },
    { type: 'box', w: 126, h: 126, d: 14, f0: 117.9, u_off: 0 },
    { type: 'cyl', dia: 70, len: 2, f0: 131.9, approx: true }
  ]
};
const X120_BODY = {
  w: 168, h: 168, d: 162, optical_axis_up_mm: 0, body_frame: BODY_FRAME,
  parts: [
    { type: 'box', w: 140, h: 140, d: 122.79, f0: 0, u_off: 0, approx: true },
    { type: 'box', w: 168, h: 168, d: 38.89, f0: 122.79, u_off: 0, approx: true },
    { type: 'cyl', dia: 95, len: 2, f0: 161.68, approx: true }
  ]
};
const X260_BODY = { w: 168, h: 168, d: 145, optical_axis_up_mm: 0, body_frame: BODY_FRAME };

export const CAMERA_BODY_MM = {
  x13: X13_BODY,
  x13w: X13_BODY,
  x22: X22_BODY,
  x41: X41_BODY,
  x41w: X41_BODY,
  x120: X120_BODY,
  x120w: X120_BODY,
  x260: X260_BODY,
  x260w: X260_BODY,
  f3: {
    w: 45, h: 75, d: 37, optical_axis_up_mm: 14.8, body_frame: BODY_FRAME,
    parts: [
      { type: 'box', w: 43.2, h: 74.8, d: 19.4, f0: 0, u_off: -14.8 },
      { type: 'cyl', dia: 48.4, len: 17.2, f0: 19.4 }
    ]
  },
  f13: {
    w: 54, h: 81, d: 42, optical_axis_up_mm: 16.0, body_frame: BODY_FRAME,
    parts: [
      { type: 'box', w: 43.9, h: 81.0, d: 27.8, f0: 0, u_off: -16.0 },
      { type: 'cyl', dia: 53.7, len: 14.7, f0: 27.8 }
    ]
  }
};

export function getCameraBodyMm(modelKey) {
  return CAMERA_BODY_MM[String(modelKey || '').toLowerCase()] || null;
}
