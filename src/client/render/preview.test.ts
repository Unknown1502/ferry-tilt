import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AimPreview } from './preview';

const RECT = { minX: -0.5, maxX: 0.5, minZ: -0.5, maxZ: 0.5 };

const dropLine = (preview: AimPreview): THREE.Line => {
  const line = preview.group.children.find(
    (o): o is THREE.Line => o instanceof THREE.Line && o.material instanceof THREE.LineDashedMaterial
  );
  if (!line) throw new Error('dashed drop line missing');
  return line;
};

describe('AimPreview drop line', () => {
  // update() runs every aiming frame. three.js allocates one GPU buffer per
  // attribute object, so a fresh attribute per frame grew GPU buffers by one
  // per frame for as long as the player aimed (seen in the browser: 121 frames,
  // 121 new buffers).
  it('updates its dash distances in place instead of allocating a new attribute per frame', () => {
    const preview = new AimPreview();
    const line = dropLine(preview);
    preview.update(0, 3, 0, 0, 0.4, 0.4, RECT, []);
    const first = line.geometry.getAttribute('lineDistance');
    if (!(first instanceof THREE.BufferAttribute)) throw new Error('lineDistance is not a plain BufferAttribute');
    const version = first.version;
    preview.update(0.5, 2.5, -0.2, 1, 0.4, 0.4, RECT, []);
    expect(line.geometry.getAttribute('lineDistance')).toBe(first);
    // Changed in place, so it must still be flagged for upload.
    expect(first.version).toBeGreaterThan(version);
  });

  it('dashes the drop line by its length, as three.js computeLineDistances would', () => {
    const preview = new AimPreview();
    const line = dropLine(preview);
    for (const [x, y, z] of [
      [0.3, 2.5, -0.2],
      [-1.1, 4.25, 0.7],
    ] as const) {
      preview.update(x, y, z, 0, 0.4, 0.6, RECT, []);
      const reference = new THREE.Line(line.geometry.clone());
      reference.computeLineDistances();
      const expected = reference.geometry.getAttribute('lineDistance');
      const actual = line.geometry.getAttribute('lineDistance');
      expect(actual.count).toBe(2);
      expect(actual.getX(0)).toBe(0);
      expect(actual.getX(1)).toBeCloseTo(expected.getX(1), 5);
    }
  });
});
