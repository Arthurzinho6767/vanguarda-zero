import * as THREE from 'three';

const textureCache = new Map<string, THREE.CanvasTexture>();
const normalCache = new Map<string, THREE.DataTexture>();

export type SurfaceType =
  | 'concrete'
  | 'asphalt'
  | 'sand'
  | 'grass'
  | 'metal_industrial'
  | 'tech_panel'
  | 'wood_crate'
  | 'brick_ruin'
  | 'camo_digital'
  | 'camo_tiger'
  | 'camo_carbon'
  | 'camo_hex'
  | 'camo_gold'
  | 'camo_urban_swat'
  | 'gunmetal'
  | 'polymer_grip'
  | 'fabric_ripstop'
  | 'skin_human'
  | 'leather_boot'
  | 'kevlar_weave';

function createCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function seededNoise(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function getProceduralTexture(
  type: SurfaceType,
  maxAnisotropy = 4,
  repeatX = 1,
  repeatY = 1,
  tintHex?: string,
  secondaryHex?: string
): THREE.CanvasTexture {
  const key = `${type}_${repeatX}_${repeatY}_${tintHex || ''}_${secondaryHex || ''}`;
  if (textureCache.has(key)) {
    return textureCache.get(key)!;
  }

  const size = 256;
  const [canvas, ctx] = createCanvas(size);
  const rand = seededNoise(type.length * 1337 + 42);

  if (type === 'concrete') {
    ctx.fillStyle = tintHex || '#686d73';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 4200; i++) {
      const v = Math.floor(80 + rand() * 62);
      ctx.fillStyle = `rgba(${v},${v},${v + 2},0.22)`;
      ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 4, 2 + rand() * 4);
    }
    ctx.strokeStyle = 'rgba(18,20,24,0.32)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, size - 2, size - 2);
  } else if (type === 'asphalt') {
    ctx.fillStyle = tintHex || '#202328';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 5600; i++) {
      const v = Math.floor(18 + rand() * 52);
      ctx.fillStyle = `rgba(${v},${v},${v + 3},0.36)`;
      ctx.fillRect(rand() * size, rand() * size, 1.5 + rand() * 2, 1.5 + rand() * 2);
    }
    ctx.fillStyle = 'rgba(235, 185, 55, 0.42)';
    ctx.fillRect(size * 0.48, 0, size * 0.04, size * 0.34);
    ctx.fillRect(size * 0.48, size * 0.56, size * 0.04, size * 0.34);
  } else if (type === 'sand') {
    ctx.fillStyle = tintHex || '#c29f68';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 5) {
      ctx.fillStyle = `rgba(165,124,70,${0.08 + Math.sin(y * 0.14) * 0.06})`;
      ctx.fillRect(0, y, size, 3);
    }
    for (let i = 0; i < 3400; i++) {
      const bright = rand() > 0.5 ? '245,220,175' : '115,85,44';
      ctx.fillStyle = `rgba(${bright},0.18)`;
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  } else if (type === 'grass') {
    ctx.fillStyle = tintHex || '#293f25';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 4200; i++) {
      const g = Math.floor(48 + rand() * 58);
      ctx.fillStyle = `rgba(${Math.floor(g * 0.58)},${g},${Math.floor(g * 0.4)},0.34)`;
      ctx.fillRect(rand() * size, rand() * size, 2, 4 + rand() * 4);
    }
  } else if (type === 'metal_industrial') {
    ctx.fillStyle = tintHex || '#3c434b';
    ctx.fillRect(0, 0, size, size);
    for (let x = 0; x < size; x += 16) {
      ctx.fillStyle = x % 32 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.16)';
      ctx.fillRect(x, 0, 8, size);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.38)';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, size - 4, size - 4);
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = 'rgba(180,190,200,0.06)';
      ctx.fillRect(rand() * size, rand() * size, 6, 1);
    }
  } else if (type === 'tech_panel') {
    ctx.fillStyle = tintHex || '#141e28';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(6, 182, 212, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, size - 16, size - 16);
    ctx.strokeRect(24, 24, size - 48, size - 48);
    ctx.fillStyle = 'rgba(34, 211, 238, 0.16)';
    ctx.fillRect(28, 28, 36, 8);
    ctx.fillRect(size - 64, size - 36, 36, 8);
  } else if (type === 'wood_crate') {
    ctx.fillStyle = tintHex || '#775633';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 32) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(0, y, size, 3);
      for (let i = 0; i < 45; i++) {
        ctx.fillStyle = 'rgba(40,22,8,0.16)';
        ctx.fillRect(rand() * size, y + rand() * 28, 25 + rand() * 42, 2);
      }
    }
    ctx.strokeStyle = '#473018';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, size - 14, size - 14);
    ctx.beginPath();
    ctx.moveTo(10, 10);
    ctx.lineTo(size - 10, size - 10);
    ctx.lineWidth = 10;
    ctx.stroke();
  } else if (type === 'brick_ruin') {
    ctx.fillStyle = tintHex || '#52443e';
    ctx.fillRect(0, 0, size, size);
    const bh = 24;
    const bw = 48;
    for (let row = 0; row < size / bh; row++) {
      const offset = (row % 2) * (bw / 2);
      for (let col = -1; col < size / bw + 1; col++) {
        const shade = Math.floor(66 + rand() * 38);
        ctx.fillStyle = `rgb(${shade + 18},${shade},${shade - 6})`;
        ctx.fillRect(col * bw + offset + 2, row * bh + 2, bw - 4, bh - 4);
      }
    }
  } else if (type === 'gunmetal') {
    ctx.fillStyle = tintHex || '#24272d';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2400; i++) {
      const v = rand() > 0.5 ? 255 : 0;
      ctx.fillStyle = `rgba(${v},${v},${v},0.035)`;
      ctx.fillRect(rand() * size, rand() * size, 18, 1);
    }
  } else if (type === 'polymer_grip') {
    ctx.fillStyle = tintHex || '#16181c';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 6) {
      for (let x = 0; x < size; x += 6) {
        ctx.fillStyle = (x + y) % 12 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.22)';
        ctx.fillRect(x, y, 4, 4);
      }
    }
  } else if (type === 'camo_digital') {
    ctx.fillStyle = tintHex || '#a68f68';
    ctx.fillRect(0, 0, size, size);
    const colors = [secondaryHex || '#5c4d36', '#8a7657', '#d9c6a3'];
    for (let i = 0; i < 220; i++) {
      ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
      const w = (1 + Math.floor(rand() * 4)) * 8;
      const h = (1 + Math.floor(rand() * 3)) * 8;
      ctx.fillRect(Math.floor(rand() * 32) * 8, Math.floor(rand() * 32) * 8, w, h);
    }
  } else if (type === 'camo_tiger') {
    ctx.fillStyle = tintHex || '#3a4d34';
    ctx.fillRect(0, 0, size, size);
    const colors = [secondaryHex || '#1f261b', '#6c8056', '#283322'];
    for (let i = 0; i < 75; i++) {
      ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
      ctx.beginPath();
      const x = rand() * size;
      const y = rand() * size;
      ctx.ellipse(x, y, 26 + rand() * 35, 6 + rand() * 10, rand() * 0.7 - 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type === 'camo_carbon') {
    ctx.fillStyle = tintHex || '#18181b';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 8) {
      for (let x = 0; x < size; x += 8) {
        ctx.fillStyle = (x + y) % 16 === 0 ? '#27272a' : '#111114';
        ctx.fillRect(x, y, 7, 7);
      }
    }
    ctx.fillStyle = secondaryHex || '#881313';
    ctx.fillRect(0, size * 0.42, size, 16);
  } else if (type === 'camo_hex') {
    ctx.fillStyle = tintHex || '#cbd5e1';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = secondaryHex || '#334155';
    ctx.lineWidth = 2;
    for (let y = 0; y < size; y += 24) {
      for (let x = 0; x < size; x += 24) {
        ctx.strokeRect(x + (y % 48 === 0 ? 0 : 12), y, 20, 20);
      }
    }
  } else if (type === 'camo_gold') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#b57b14');
    grad.addColorStop(0.5, '#f4cf58');
    grad.addColorStop(1, '#9c670d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 600; i++) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(rand() * size, rand() * size, 14, 1);
    }
  } else if (type === 'camo_urban_swat') {
    // Organic smoky slate-blue, charcoal, navy & ice-gray urban SWAT camouflage
    ctx.fillStyle = tintHex || '#273549';
    ctx.fillRect(0, 0, size, size);
    const palette = secondaryHex
      ? [secondaryHex, '#141922', '#475f7d', '#8da0b5', '#d5dde6']
      : ['#11161f', '#1c2636', '#435c7a', '#6f87a3', '#cbd5e1', '#e2e8f0'];
    for (let i = 0; i < 110; i++) {
      const col = palette[Math.floor(rand() * palette.length)];
      const cx = rand() * size;
      const cy = rand() * size;
      const rx = 14 + rand() * 34;
      const ry = 9 + rand() * 22;
      const rot = rand() * Math.PI;
      // Draw tiled across edges for seamless wrapping
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          if (
            cx + ox < -rx * 2 ||
            cx + ox > size + rx * 2 ||
            cy + oy < -ry * 2 ||
            cy + oy > size + ry * 2
          ) {
            continue;
          }
          const grad = ctx.createRadialGradient(cx + ox, cy + oy, rx * 0.12, cx + ox, cy + oy, rx);
          grad.addColorStop(0, col);
          grad.addColorStop(0.68, col);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.save();
          ctx.translate(cx + ox, cy + oy);
          ctx.rotate(rot);
          ctx.scale(1, ry / rx);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
    // Subtle ripstop fabric weave & crease shading
    for (let y = 0; y < size; y += 6) {
      ctx.fillStyle = 'rgba(0,0,0,0.08)';
      ctx.fillRect(0, y, size, 1);
    }
    for (let x = 0; x < size; x += 6) {
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(x, 0, 1, size);
    }
  } else if (type === 'fabric_ripstop') {
    ctx.fillStyle = tintHex || '#2c333d';
    ctx.fillRect(0, 0, size, size);
    // Fine ripstop crosshatch grid + subtle fold shading
    for (let y = 0; y < size; y += 8) {
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(0, y, size, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.08)';
      ctx.fillRect(0, y + 4, size, 1);
    }
    for (let x = 0; x < size; x += 8) {
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(x, 0, 1, size);
    }
    for (let i = 0; i < 2200; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(rand() * size, rand() * size, 3, 3);
    }
  } else if (type === 'skin_human') {
    ctx.fillStyle = tintHex || '#c79377';
    ctx.fillRect(0, 0, size, size);
    // Subtle natural skin subsurface warmth & fine pores
    for (let i = 0; i < 2600; i++) {
      const warm = rand() > 0.45;
      ctx.fillStyle = warm ? 'rgba(185,95,70,0.055)' : 'rgba(95,55,40,0.045)';
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  } else if (type === 'leather_boot') {
    ctx.fillStyle = tintHex || '#16181c';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 1800; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.18)';
      ctx.fillRect(rand() * size, rand() * size, 3 + rand() * 3, 2);
    }
  } else if (type === 'kevlar_weave') {
    ctx.fillStyle = tintHex || '#20242b';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 6) {
      for (let x = 0; x < size; x += 6) {
        ctx.fillStyle = (x + y) % 12 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.15)';
        ctx.fillRect(x, y, 5, 5);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;

  textureCache.set(key, tex);
  return tex;
}

// Generate tangent-space linear normal map from a height-field for realistic 3D relief
export function getProceduralNormalMap(
  type:
    | 'concrete'
    | 'asphalt'
    | 'sand'
    | 'grass'
    | 'metal_industrial'
    | 'wood_crate'
    | 'brick_ruin'
    | 'polymer_grip'
    | 'fabric_ripstop'
    | 'kevlar_weave',
  maxAnisotropy = 4,
  repeatX = 1,
  repeatY = 1,
  strength = 2.0
): THREE.DataTexture {
  const key = `norm_${type}_${repeatX}_${repeatY}_${strength}`;
  if (normalCache.has(key)) {
    return normalCache.get(key)!;
  }

  const size = 128;
  const height = new Float32Array(size * size);
  const rand = seededNoise(type.length * 919 + 11);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let h = rand() * 0.25;
      if (type === 'brick_ruin') {
        const row = Math.floor(y / 12);
        const bx = (x + (row % 2) * 12) % 24;
        const by = y % 12;
        h = bx < 2 || by < 2 ? 0.1 : 0.75 + rand() * 0.2;
      } else if (type === 'metal_industrial') {
        h = 0.5 + Math.sin((x / size) * Math.PI * 16) * 0.38;
      } else if (type === 'wood_crate') {
        h = 0.5 + Math.sin(y * 0.45) * 0.22 + (x < 6 || x > size - 6 ? 0.35 : 0);
      } else if (type === 'sand') {
        h = 0.5 + Math.sin(y * 0.3 + Math.sin(x * 0.1) * 1.5) * 0.3 + rand() * 0.15;
      } else if (type === 'polymer_grip' || type === 'kevlar_weave') {
        h = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0 ? 0.85 : 0.2;
      } else if (type === 'fabric_ripstop') {
        h = (x % 6 === 0 || y % 6 === 0 ? 0.85 : 0.42) + Math.sin(y * 0.18) * 0.12 + rand() * 0.08;
      } else if (type === 'asphalt' || type === 'concrete') {
        h = 0.4 + rand() * 0.45;
      } else if (type === 'grass') {
        h = 0.3 + rand() * 0.65;
      }
      height[y * size + x] = h;
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;

      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;

      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const normalTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  // Normal maps MUST remain in linear space (NoColorSpace)
  normalTex.wrapS = THREE.RepeatWrapping;
  normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.repeat.set(repeatX, repeatY);
  normalTex.anisotropy = Math.min(8, maxAnisotropy);
  normalTex.needsUpdate = true;

  normalCache.set(key, normalTex);
  return normalTex;
}
