// Published OptiTrack camera body dimensions (width, height, depth in mm).
// Source URLs:
// - PrimeX 13 / 13W: https://optitrack.com/cameras/primex-13/ (68.9 x 68.9 x 54.6 mm)
// - PrimeX 22: https://optitrack.com/cameras/primex-22/ (126 x 126 x 106.4 mm)
// - PrimeX 41 / 41W: https://optitrack.com/cameras/primex-41/ (126 x 126 x 149.9 mm)
// - PrimeX 120 / 120W: https://optitrack.com/cameras/primex-120/ (168 x 168 x 161.7 mm)
// - PrimeX 260 / 260W: https://optitrack.com/cameras/primex-260/ (168 x 168 x 144.75 mm)
// - Flex 3: https://optitrack.com/cameras/flex-3/ (45.2 x 74.7 x 36.6 mm)
// - Flex 13: https://optitrack.com/cameras/flex-13/ (53.8 x 81.0 x 42.4 mm)
// Models without published body dimensions (e.g. "custom") return null.
export const CAMERA_BODY_MM = {
  x13: { w: 69, h: 69, d: 55 },
  x13w: { w: 69, h: 69, d: 55 },
  x22: { w: 126, h: 126, d: 106 },
  x41: { w: 126, h: 126, d: 150 },
  x41w: { w: 126, h: 126, d: 150 },
  x120: { w: 168, h: 168, d: 162 },
  x120w: { w: 168, h: 168, d: 162 },
  x260: { w: 168, h: 168, d: 145 },
  x260w: { w: 168, h: 168, d: 145 },
  f3: { w: 45, h: 75, d: 37 },
  f13: { w: 54, h: 81, d: 42 }
};

export function getCameraBodyMm(modelKey) {
  return CAMERA_BODY_MM[String(modelKey || '').toLowerCase()] || null;
}
