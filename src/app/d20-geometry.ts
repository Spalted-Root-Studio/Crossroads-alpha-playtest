import { Quaternion, Vector3 } from 'three';

const PHI = (1 + Math.sqrt(5)) / 2;
const SCALE = 1 / Math.sqrt(1 + PHI * PHI);

export const D20_VERTICES = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
] as const satisfies readonly (readonly [number, number, number])[];

export const D20_FACES = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
] as const satisfies readonly (readonly [number, number, number])[];

export const D20_FACE_NUMBERS = [
  1, 2, 5, 6, 3, 7, 4, 8, 9, 10,
  15, 16, 19, 20, 18, 12, 11, 14, 17, 13,
] as const;

export const D20_VIEW_DIRECTION = new Vector3(0, 1, 0);
export const D20_SCREEN_UP = new Vector3(0, 0, -1);

const vertices = D20_VERTICES.map(
  ([x, y, z]) => new Vector3(x * SCALE, y * SCALE, z * SCALE),
);

function faceIndexForNumber(number: number): number {
  const faceIndex = D20_FACE_NUMBERS.indexOf(number as (typeof D20_FACE_NUMBERS)[number]);
  if (!Number.isInteger(number) || faceIndex < 0) {
    throw new RangeError(`A d20 face must be numbered from 1 to 20; received ${number}.`);
  }
  return faceIndex;
}

export function faceNormalForNumber(number: number): Vector3 {
  const face = D20_FACES[faceIndexForNumber(number)]!;
  return vertices[face[0]]!.clone().add(vertices[face[1]]!).add(vertices[face[2]]!).normalize();
}

export function faceUpDirectionForNumber(number: number): Vector3 {
  const face = D20_FACES[faceIndexForNumber(number)]!;
  const first = vertices[face[0]]!;
  const center = vertices[face[0]]!.clone().add(vertices[face[1]]!).add(vertices[face[2]]!).multiplyScalar(1 / 3);
  return first.clone().sub(center).projectOnPlane(faceNormalForNumber(number)).normalize();
}

export function finalFaceOrientation(number: number): Quaternion {
  const faceNormal = faceNormalForNumber(number);
  const orientation = new Quaternion().setFromUnitVectors(faceNormal, D20_VIEW_DIRECTION);
  const currentUp = faceUpDirectionForNumber(number)
    .applyQuaternion(orientation)
    .projectOnPlane(D20_VIEW_DIRECTION)
    .normalize();
  const roll = Math.atan2(
    new Vector3().crossVectors(currentUp, D20_SCREEN_UP).dot(D20_VIEW_DIRECTION),
    currentUp.dot(D20_SCREEN_UP),
  );
  return new Quaternion().setFromAxisAngle(D20_VIEW_DIRECTION, roll).multiply(orientation).normalize();
}

export function unitD20Vertices(): Vector3[] {
  return vertices.map((vertex) => vertex.clone());
}
