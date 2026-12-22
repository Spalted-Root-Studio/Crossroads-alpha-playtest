import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  DirectionalLight,
  EdgesGeometry,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Float32BufferAttribute,
  Vector3,
  WebGLRenderer,
  type Material,
  type Texture,
  type WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  D20_FACES,
  D20_FACE_NUMBERS,
  D20_SCREEN_UP,
  finalFaceOrientation,
  unitD20Vertices,
} from './d20-geometry';
import type { D20Finish } from './dice-presentation';

const DIE_SCALE = 0.88;
const ROLL_DURATION_MS = 1120;

interface D20FinishStyle {
  palette: readonly [string, string, string, string];
  bodyColor: number;
  bodyMetalness: number;
  bodyRoughness: number;
  bodyClearcoat: number;
  bodyClearcoatRoughness: number;
  bodyTransmission: number;
  bodyThickness: number;
  faceMetalness: number;
  faceRoughness: number;
  faceClearcoat: number;
  faceClearcoatRoughness: number;
  faceTransmission: number;
  faceThickness: number;
  faceIor: number;
  bumpScale: number;
  edgeColor: number;
  borderHighlight: string;
  borderShadow: string;
  engraving: string;
  engravingShadow: string;
  engravingHighlight: string;
}

const FINISH_STYLES: Record<D20Finish, D20FinishStyle> = {
  brass: {
    palette: ['#cdb878', '#8c6835', '#b49355', '#6c4d27'],
    bodyColor: 0x7d5e30,
    bodyMetalness: 0.72,
    bodyRoughness: 0.5,
    bodyClearcoat: 0.1,
    bodyClearcoatRoughness: 0.52,
    bodyTransmission: 0,
    bodyThickness: 0,
    faceMetalness: 0.64,
    faceRoughness: 0.52,
    faceClearcoat: 0.1,
    faceClearcoatRoughness: 0.54,
    faceTransmission: 0,
    faceThickness: 0,
    faceIor: 1.5,
    bumpScale: 0.024,
    edgeColor: 0x523716,
    borderHighlight: 'rgba(255, 232, 171, 0.46)',
    borderShadow: 'rgba(54, 33, 14, 0.72)',
    engraving: '#2a1b0e',
    engravingShadow: 'rgba(24, 15, 8, 0.9)',
    engravingHighlight: 'rgba(248, 219, 146, 0.48)',
  },
  blueMarble: {
    palette: ['#fbfaf4', '#91b5ca', '#e6f0ee', '#426b8d'],
    bodyColor: 0xa6c2ce,
    bodyMetalness: 0.035,
    bodyRoughness: 0.54,
    bodyClearcoat: 0.06,
    bodyClearcoatRoughness: 0.64,
    bodyTransmission: 0,
    bodyThickness: 0,
    faceMetalness: 0.025,
    faceRoughness: 0.56,
    faceClearcoat: 0.04,
    faceClearcoatRoughness: 0.64,
    faceTransmission: 0,
    faceThickness: 0,
    faceIor: 1.5,
    bumpScale: 0.018,
    edgeColor: 0x173b58,
    borderHighlight: 'rgba(255, 255, 250, 0.92)',
    borderShadow: 'rgba(20, 54, 80, 0.86)',
    engraving: '#071d2b',
    engravingShadow: 'rgba(3, 14, 24, 0.9)',
    engravingHighlight: 'rgba(220, 239, 247, 0.22)',
  },
  orangeResin: {
    palette: ['#d84820', '#95162c', '#f58224', '#641228'],
    bodyColor: 0x7c1427,
    bodyMetalness: 0.025,
    bodyRoughness: 0.34,
    bodyClearcoat: 0.32,
    bodyClearcoatRoughness: 0.3,
    bodyTransmission: 0.22,
    bodyThickness: 0.38,
    faceMetalness: 0.02,
    faceRoughness: 0.25,
    faceClearcoat: 0.52,
    faceClearcoatRoughness: 0.24,
    faceTransmission: 0.34,
    faceThickness: 0.44,
    faceIor: 1.46,
    bumpScale: 0.012,
    edgeColor: 0x571522,
    borderHighlight: 'rgba(255, 208, 126, 0.82)',
    borderShadow: 'rgba(81, 13, 27, 0.86)',
    engraving: '#300a10',
    engravingShadow: 'rgba(40, 4, 12, 0.94)',
    engravingHighlight: 'rgba(255, 201, 131, 0.22)',
  },
};

interface FaceMeshData {
  bodyGeometry: BufferGeometry;
  faceGeometry: BufferGeometry;
  numeralGeometry: BufferGeometry;
  edgeGeometry: BufferGeometry;
  supportPoints: Vector3[];
}

function geometryFromPositions(positions: number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function buildFaceMesh(): FaceMeshData {
  const vertices = unitD20Vertices();
  const bodyPositions: number[] = [];
  const facePositions: number[] = [];
  const numeralPositions: number[] = [];
  const faceUvs: number[] = [];
  const supportPoints = vertices.map((vertex) => vertex.clone());

  for (const face of D20_FACES) {
    const points = face.map((index) => vertices[index]!.clone());
    const center = points[0]!.clone().add(points[1]!).add(points[2]!).multiplyScalar(1 / 3);
    const normal = center.clone().normalize();
    const insetPoints = points.map((point) =>
      center.clone().add(point.sub(center).multiplyScalar(0.92)).addScaledVector(normal, 0.003),
    );
    const numeralPoints = insetPoints.map((point) => point.clone().addScaledVector(normal, 0.003));
    supportPoints.push(...insetPoints.map((point) => point.clone()), ...numeralPoints);

    const winding = points[1]!.clone().sub(points[0]!).cross(points[2]!.clone().sub(points[0]!));
    const reverse = winding.dot(normal) < 0;
    const bodyOrder = reverse
      ? [points[0]!, points[2]!, points[1]!]
      : points;
    const faceOrder = reverse
      ? [insetPoints[0]!, insetPoints[2]!, insetPoints[1]!]
      : insetPoints;
    const numeralOrder = reverse
      ? [numeralPoints[0]!, numeralPoints[2]!, numeralPoints[1]!]
      : numeralPoints;
    for (const point of bodyOrder) bodyPositions.push(point.x, point.y, point.z);
    for (const point of faceOrder) facePositions.push(point.x, point.y, point.z);
    for (const point of numeralOrder) numeralPositions.push(point.x, point.y, point.z);
    faceUvs.push(...(reverse ? [0.5, 1, 1, 0, 0, 0] : [0.5, 1, 0, 0, 1, 0]));
  }

  const bodyGeometry = geometryFromPositions(bodyPositions);
  const faceGeometry = new BufferGeometry();
  faceGeometry.setAttribute('position', new Float32BufferAttribute(facePositions, 3));
  faceGeometry.setAttribute('uv', new Float32BufferAttribute(faceUvs, 2));
  faceGeometry.computeVertexNormals();
  D20_FACES.forEach((_, index) => faceGeometry.addGroup(index * 3, 3, index));
  const numeralGeometry = new BufferGeometry();
  numeralGeometry.setAttribute('position', new Float32BufferAttribute(numeralPositions, 3));
  numeralGeometry.setAttribute('uv', new Float32BufferAttribute(faceUvs, 2));
  numeralGeometry.computeVertexNormals();
  D20_FACES.forEach((_, index) => numeralGeometry.addGroup(index * 3, 3, index));
  return {
    bodyGeometry,
    faceGeometry,
    numeralGeometry,
    edgeGeometry: new EdgesGeometry(bodyGeometry, 1),
    supportPoints,
  };
}

function makeEngravedFaceTexture(number: number, finish: D20Finish): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The d20 engraving texture could not be created.');

  const style = FINISH_STYLES[finish];
  let seed = number * 7919 + 17;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const surface = context.createLinearGradient(36, 16, 218, 242);
  style.palette.forEach((color, index) => surface.addColorStop(index / (style.palette.length - 1), color));
  context.fillStyle = surface;
  context.fillRect(0, 0, canvas.width, canvas.height);

  context.beginPath();
  context.moveTo(128, 0);
  context.lineTo(256, 256);
  context.lineTo(0, 256);
  context.closePath();
  context.clip();

  if (finish === 'blueMarble') {
    const drawMarbleSwirl = (offsetY: number): void => {
      context.beginPath();
      context.moveTo(18, 146 + offsetY);
      context.bezierCurveTo(42, 75 + offsetY, 151, 70 + offsetY, 218, 128 + offsetY);
      context.bezierCurveTo(267, 171 + offsetY, 202, 238 + offsetY, 128, 226 + offsetY);
      context.bezierCurveTo(70, 218 + offsetY, 52, 174 + offsetY, 91, 151 + offsetY);
      context.bezierCurveTo(120, 134 + offsetY, 169, 148 + offsetY, 164, 176 + offsetY);
      context.stroke();
    };
    context.strokeStyle = 'rgba(9, 39, 75, 0.78)';
    context.lineWidth = 8;
    drawMarbleSwirl(0);
    context.strokeStyle = 'rgba(248, 253, 250, 0.78)';
    context.lineWidth = 1.6;
    drawMarbleSwirl(-2);

    for (let vein = 0; vein < 7; vein++) {
      const startY = random() * 260;
      const endY = startY + (random() - 0.5) * 150;
      const firstX = 42 + random() * 56;
      const firstY = startY + (random() - 0.5) * 110;
      const secondX = 155 + random() * 56;
      const secondY = endY + (random() - 0.5) * 130;
      context.beginPath();
      context.moveTo(-24, startY);
      context.bezierCurveTo(firstX, firstY, secondX, secondY, 280, endY);
      context.strokeStyle = vein % 2 === 0
        ? 'rgba(7, 37, 73, 0.9)'
        : 'rgba(27, 70, 105, 0.76)';
      context.lineWidth = 6 + random() * 7;
      context.stroke();
      context.beginPath();
      context.moveTo(-24, startY - 2);
      context.bezierCurveTo(firstX, firstY - 2, secondX, secondY - 2, 280, endY - 2);
      context.strokeStyle = 'rgba(250, 255, 252, 0.82)';
      context.lineWidth = 1.2 + random() * 1.8;
      context.stroke();
    }
    for (let branch = 0; branch < 7; branch++) {
      const startX = random() * 236;
      const startY = random() * 250;
      context.strokeStyle = 'rgba(10, 38, 72, 0.72)';
      context.lineWidth = 1.5 + random() * 2.4;
      context.beginPath();
      context.moveTo(startX, startY);
      context.bezierCurveTo(
        startX + (random() - 0.5) * 34,
        startY + 10 + random() * 24,
        startX + 18 + random() * 36,
        startY + 18 + random() * 48,
        startX + 28 + random() * 50,
        startY + 34 + random() * 58,
      );
      context.stroke();
    }
  } else if (finish === 'orangeResin') {
    for (let swirl = 0; swirl < 9; swirl++) {
      const startY = random() * 270;
      const endY = startY + (random() - 0.5) * 120;
      context.strokeStyle = swirl % 2 === 0
        ? 'rgba(255, 174, 54, 0.68)'
        : 'rgba(91, 8, 31, 0.5)';
      context.lineWidth = 4 + random() * 10;
      context.beginPath();
      context.moveTo(-24, startY);
      context.bezierCurveTo(
        48 + random() * 42,
        startY + (random() - 0.5) * 94,
        166 + random() * 52,
        endY + (random() - 0.5) * 90,
        280,
        endY,
      );
      context.stroke();
    }
    for (let sparkle = 0; sparkle < 72; sparkle++) {
      const x = 20 + random() * 216;
      const y = 18 + random() * 220;
      const radius = 1.2 + random() * 3.2;
      context.fillStyle = sparkle % 3 === 0
        ? 'rgba(255, 255, 239, 0.98)'
        : 'rgba(255, 218, 147, 0.94)';
      context.beginPath();
      if (sparkle % 5 === 0) {
        context.moveTo(x, y - radius * 2.8);
        context.lineTo(x + radius * 0.55, y - radius * 0.55);
        context.lineTo(x + radius * 2.8, y);
        context.lineTo(x + radius * 0.55, y + radius * 0.55);
        context.lineTo(x, y + radius * 2.8);
        context.lineTo(x - radius * 0.55, y + radius * 0.55);
        context.lineTo(x - radius * 2.8, y);
        context.lineTo(x - radius * 0.55, y - radius * 0.55);
        context.closePath();
      } else {
        context.arc(x, y, radius, 0, Math.PI * 2);
      }
      context.fill();
    }
  } else {
    for (let scratch = 0; scratch < 18; scratch++) {
      const x = 28 + random() * 200;
      const y = 25 + random() * 205;
      context.strokeStyle = scratch % 2 === 0 ? 'rgba(255, 241, 197, 0.20)' : 'rgba(62, 39, 19, 0.16)';
      context.lineWidth = random() < 0.8 ? 1 : 2;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + (random() - 0.5) * 13, y + (random() - 0.5) * 9);
      context.stroke();
    }
  }

  context.strokeStyle = style.borderHighlight;
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(128, 19);
  context.lineTo(232, 229);
  context.lineTo(24, 229);
  context.closePath();
  context.stroke();
  context.strokeStyle = style.borderShadow;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(128, 31);
  context.lineTo(219, 217);
  context.lineTo(37, 217);
  context.closePath();
  context.stroke();

  context.save();
  context.translate(128, 49);
  context.strokeStyle = style.engravingShadow;
  context.lineWidth = 2;
  context.beginPath();
  for (let point = 0; point < 16; point++) {
    const angle = -Math.PI / 2 + point * Math.PI / 8;
    const radius = point % 2 === 0 ? 20 : 6;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (point === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.closePath();
  context.stroke();
  context.strokeStyle = style.engravingHighlight;
  context.lineWidth = 1.25;
  context.beginPath();
  context.arc(0, 0, 24, 0, Math.PI * 2);
  context.moveTo(-8, 0);
  context.lineTo(8, 0);
  context.moveTo(0, -8);
  context.lineTo(0, 8);
  context.moveTo(-5.5, -5.5);
  context.lineTo(5.5, 5.5);
  context.moveTo(-5.5, 5.5);
  context.lineTo(5.5, -5.5);
  context.stroke();
  context.strokeStyle = style.engravingShadow;
  context.lineWidth = 1;
  context.beginPath();
  context.arc(0, 0, 8, 0, Math.PI * 2);
  context.moveTo(-7, 0);
  context.lineTo(7, 0);
  context.moveTo(0, -7);
  context.lineTo(0, 7);
  context.stroke();
  context.restore();

  for (const [x, y] of [[128, 26], [35, 213], [221, 213]] as const) {
    context.fillStyle = style.engravingShadow;
    context.beginPath();
    context.arc(x, y, 3.2, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = style.engravingHighlight;
    context.beginPath();
    context.arc(x - 1, y - 1, 1.1, 0, Math.PI * 2);
    context.fill();
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function makeEngravedNumeralTexture(number: number, finish: D20Finish): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The d20 numeral engraving could not be created.');
  const style = FINISH_STYLES[finish];
  const numeral = String(number);
  const numeralX = canvas.width / 2;
  const numeralY = (canvas.height * 2) / 3;

  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `700 ${numeral.length === 1 ? 108 : 88}px Georgia, "Times New Roman", serif`;
  context.fillStyle = style.engravingShadow;
  context.fillText(numeral, numeralX + 2, numeralY + 2);
  context.strokeStyle = style.engravingShadow;
  context.lineWidth = 5;
  context.strokeText(numeral, numeralX, numeralY);
  context.fillStyle = style.engraving;
  context.fillText(numeral, numeralX, numeralY);
  context.strokeStyle = style.engravingHighlight;
  context.lineWidth = 1;
  context.strokeText(numeral, numeralX - 1, numeralY - 1);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createFinishMaterials(finish: D20Finish): {
  body: MeshPhysicalMaterial;
  faces: MeshPhysicalMaterial[];
  numerals: MeshBasicMaterial[];
  textures: CanvasTexture[];
} {
  const style = FINISH_STYLES[finish];
  const body = new MeshPhysicalMaterial({
    color: style.bodyColor,
    metalness: style.bodyMetalness,
    roughness: style.bodyRoughness,
    clearcoat: style.bodyClearcoat,
    clearcoatRoughness: style.bodyClearcoatRoughness,
    transmission: style.bodyTransmission,
    thickness: style.bodyThickness,
  });
  const faceTextures = D20_FACE_NUMBERS.map((number) => makeEngravedFaceTexture(number, finish));
  const faces = faceTextures.map((texture) => new MeshPhysicalMaterial({
    map: texture,
    bumpMap: texture,
    bumpScale: style.bumpScale,
    metalness: style.faceMetalness,
    roughness: style.faceRoughness,
    clearcoat: style.faceClearcoat,
    clearcoatRoughness: style.faceClearcoatRoughness,
    transmission: style.faceTransmission,
    thickness: style.faceThickness,
    ior: style.faceIor,
  }));
  const numeralTextures = D20_FACE_NUMBERS.map((number) => makeEngravedNumeralTexture(number, finish));
  const numerals = numeralTextures.map((texture) => new MeshBasicMaterial({
    map: texture,
    transparent: true,
    alphaTest: 0.02,
    depthWrite: false,
    toneMapped: false,
  }));
  return { body, faces, numerals, textures: [...faceTextures, ...numeralTextures] };
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

function disposeRoomEnvironment(scene: Scene): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

export class DiceTrayRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(37, 1, 0.1, 50);
  private readonly die = new Group();
  private bodyMesh!: Mesh;
  private faceMesh!: Mesh;
  private numeralMesh!: Mesh;
  private edgeMaterial!: LineBasicMaterial;
  private supportPoints: Vector3[] = [];
  private readonly ownedGeometries: BufferGeometry[] = [];
  private readonly ownedMaterials: Material[] = [];
  private readonly ownedTextures: Texture[] = [];
  private finishMaterials: Material[] = [];
  private finishTextures: Texture[] = [];
  private finish: D20Finish;
  private environmentTarget: WebGLRenderTarget | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private container: HTMLElement | null = null;
  private eventId: string | null = null;
  private animationFrame: number | null = null;
  private animationToken = 0;
  private disposed = false;

  constructor(finish: D20Finish = 'brass') {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
    if (!context) throw new Error('WebGL 2 is unavailable.');

    this.canvas = canvas;
    this.canvas.setAttribute('aria-hidden', 'true');
    this.renderer = new WebGLRenderer({
      canvas,
      context,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });

    try {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.outputColorSpace = SRGBColorSpace;
      this.renderer.toneMapping = ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = PCFShadowMap;

      const room = new RoomEnvironment();
      const pmrem = new PMREMGenerator(this.renderer);
      try {
        this.environmentTarget = pmrem.fromScene(room, 0.04);
        this.scene.environment = this.environmentTarget.texture;
      } finally {
        pmrem.dispose();
        disposeRoomEnvironment(room);
      }

      this.scene.add(new HemisphereLight(0xffebbd, 0x263c2d, 0.9));
      const keyLight = new DirectionalLight(0xffdf9a, 3);
      keyLight.position.set(-2.4, 4.8, 3.2);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(512, 512);
      keyLight.shadow.camera.left = -2;
      keyLight.shadow.camera.right = 2;
      keyLight.shadow.camera.top = 2;
      keyLight.shadow.camera.bottom = -2;
      keyLight.shadow.bias = -0.0004;
      this.scene.add(keyLight);
      const fillLight = new AmbientLight(0xf0f3ff, 0.17);
      this.scene.add(fillLight);

      const faceData = buildFaceMesh();
      this.ownedGeometries.push(
        faceData.bodyGeometry,
        faceData.faceGeometry,
        faceData.numeralGeometry,
        faceData.edgeGeometry,
      );
      this.supportPoints = faceData.supportPoints;
      const finishMaterials = createFinishMaterials(finish);
      this.finish = finish;
      this.finishMaterials = [finishMaterials.body, ...finishMaterials.faces, ...finishMaterials.numerals];
      this.finishTextures = finishMaterials.textures;
      this.ownedMaterials.push(...this.finishMaterials);
      this.ownedTextures.push(...this.finishTextures);
      this.bodyMesh = new Mesh(faceData.bodyGeometry, finishMaterials.body);
      this.bodyMesh.castShadow = true;
      this.bodyMesh.receiveShadow = true;
      this.faceMesh = new Mesh(faceData.faceGeometry, finishMaterials.faces);
      this.faceMesh.castShadow = true;
      this.faceMesh.receiveShadow = true;
      this.numeralMesh = new Mesh(faceData.numeralGeometry, finishMaterials.numerals);
      this.numeralMesh.renderOrder = 2;
      this.edgeMaterial = new LineBasicMaterial({
        color: FINISH_STYLES[finish].edgeColor,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      });
      this.ownedMaterials.push(this.edgeMaterial);
      const edgeLines = new LineSegments(faceData.edgeGeometry, this.edgeMaterial);
      edgeLines.scale.setScalar(1.001);
      edgeLines.renderOrder = 1;
      this.die.add(this.bodyMesh, this.faceMesh, edgeLines, this.numeralMesh);
      this.die.scale.setScalar(DIE_SCALE);

      const floorGeometry = new PlaneGeometry(10, 10);
      floorGeometry.rotateX(-Math.PI / 2);
      this.ownedGeometries.push(floorGeometry);
      const floorMaterial = new ShadowMaterial({ opacity: 0.31 });
      this.ownedMaterials.push(floorMaterial);
      const floor = new Mesh(floorGeometry, floorMaterial);
      floor.position.y = 0.004;
      floor.receiveShadow = true;
      this.scene.add(floor, this.die);

      this.camera.up.set(0, 0, -1);
      this.camera.position.set(0, 3.5, 0);
      this.camera.lookAt(0, 0.64, 0);
      this.setRestingPose(finalFaceOrientation(1), 0, 0);
      this.resizeObserver = typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => this.resize());
      this.renderer.setSize(1, 1, false);
    } catch (error) {
      for (const geometry of this.ownedGeometries) geometry.dispose();
      for (const texture of this.ownedTextures) texture.dispose();
      for (const material of this.ownedMaterials) material.dispose();
      this.environmentTarget?.dispose();
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      throw error;
    }
  }

  mount(container: HTMLElement): void {
    if (this.disposed) throw new Error('The d20 renderer has been disposed.');
    if (this.container !== container) {
      this.resizeObserver?.disconnect();
      container.append(this.canvas);
      this.container = container;
      this.resizeObserver?.observe(container);
    }
    this.resize();
  }

  setFinish(finish: D20Finish): void {
    if (this.disposed || finish === this.finish) return;
    for (const material of this.finishMaterials) {
      const index = this.ownedMaterials.indexOf(material);
      if (index >= 0) this.ownedMaterials.splice(index, 1);
      material.dispose();
    }
    for (const texture of this.finishTextures) {
      const index = this.ownedTextures.indexOf(texture);
      if (index >= 0) this.ownedTextures.splice(index, 1);
      texture.dispose();
    }

    const resources = createFinishMaterials(finish);
    this.bodyMesh.material = resources.body;
    this.faceMesh.material = resources.faces;
    this.numeralMesh.material = resources.numerals;
    this.edgeMaterial.color.setHex(FINISH_STYLES[finish].edgeColor);
    this.finishMaterials = [resources.body, ...resources.faces, ...resources.numerals];
    this.finishTextures = resources.textures;
    this.ownedMaterials.push(...this.finishMaterials);
    this.ownedTextures.push(...this.finishTextures);
    this.finish = finish;
    this.render();
  }

  showResult(roll: number, identity: string, animate: boolean, settleImmediately = false): void {
    if (this.disposed) return;
    const target = finalFaceOrientation(roll);
    if (this.eventId === identity) {
      if (animate) return;
      if (this.animationFrame !== null && !settleImmediately) return;
      this.cancelAnimation();
      this.setRestingPose(target, this.die.position.x, this.die.position.z);
      this.render();
      return;
    }

    this.cancelAnimation();
    this.eventId = identity;
    if (!animate) {
      this.setRestingPose(target, this.die.position.x, this.die.position.z);
      this.render();
      return;
    }

    const hash = stableHash(identity);
    const start = this.die.quaternion.clone();
    const landingX = ((hash & 0xff) / 255 - 0.5) * 0.16;
    const landingZ = (((hash >>> 8) & 0xff) / 255 - 0.5) * 0.16;
    const landing = new Vector3(landingX, this.supportHeight(target), landingZ);
    const launch = this.die.position.clone();
    launch.x += ((hash >>> 16) / 0xffff - 0.5) * 0.25;
    launch.z += ((hash >>> 24) / 0xff - 0.5) * 0.25;
    launch.y = landing.y + 0.66;

    const startedAt = performance.now();
    const token = this.animationToken;
    const axisA = new Vector3(1, 0.42, 0.68).normalize();
    const axisB = new Vector3(-0.3, 0.88, 0.36).normalize();
    const tick = (now: number): void => {
      if (this.disposed || token !== this.animationToken) return;
      const progress = Math.min(1, (now - startedAt) / ROLL_DURATION_MS);
      const eased = progress * progress * (3 - 2 * progress);
      const spinProgress = 1 - (1 - progress) ** 3;
      const orientation = start.clone().slerp(target, eased);
      orientation
        .multiply(new Quaternion().setFromAxisAngle(axisA, Math.PI * 6 * spinProgress))
        .multiply(new Quaternion().setFromAxisAngle(axisB, Math.PI * 4 * spinProgress));
      const wobble = Math.sin(progress * Math.PI * 5) * (1 - progress) ** 2 * 0.12;
      orientation.multiply(new Quaternion().setFromAxisAngle(D20_SCREEN_UP, wobble));
      this.die.quaternion.copy(orientation);

      const drift = Math.sin(progress * Math.PI);
      const bounce = Math.abs(Math.sin(progress * Math.PI * 3)) * 0.22 * (1 - progress) ** 2;
      this.die.position.set(
        launch.x + (landing.x - launch.x) * progress + drift * 0.12,
        landing.y + (launch.y - landing.y) * (1 - eased) + bounce,
        launch.z + (landing.z - launch.z) * progress - drift * 0.08,
      );

      if (progress >= 1) {
        this.setRestingPose(target, landing.x, landing.z);
        this.animationFrame = null;
      } else {
        this.animationFrame = window.requestAnimationFrame(tick);
      }
      this.render();
    };
    this.animationFrame = window.requestAnimationFrame(tick);
  }

  cancelAnimation(): void {
    this.animationToken++;
    if (this.animationFrame !== null) {
      window.cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelAnimation();
    this.resizeObserver?.disconnect();
    this.container = null;
    this.canvas.remove();
    for (const geometry of this.ownedGeometries) geometry.dispose();
    for (const texture of this.ownedTextures) texture.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    this.environmentTarget?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private supportHeight(orientation: Quaternion): number {
    let lowest = Infinity;
    for (const point of this.supportPoints) {
      lowest = Math.min(lowest, point.clone().applyQuaternion(orientation).y);
    }
    return -lowest * DIE_SCALE + 0.008;
  }

  private setRestingPose(orientation: Quaternion, x: number, z: number): void {
    this.die.quaternion.copy(orientation);
    this.die.position.set(x, this.supportHeight(orientation), z);
  }

  private resize(): void {
    if (!this.container || this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  private render(): void {
    if (!this.disposed) this.renderer.render(this.scene, this.camera);
  }
}
