import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Post-traite les 5 assets Nano Banana pour le jeu ORBITES.
 * - Détourage propre par flood-fill BFS depuis les 4 bords (préserve les ombres internes).
 * - Rotation optionnelle pour garantir que le nez de la sonde pointe vers la droite (+X).
 * - Redimensionnement exact aux spécifications de CANAL/001_claude.md.
 *
 * Usage:
 *   node scripts/process_orbites_assets.mjs --config <json-path>
 *   (ou en éditant les chemins ci-dessous / variables env)
 *
 * Signé : Antigravity
 */

function runFfmpeg(args, inputBuffer = undefined) {
  return execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    input: inputBuffer,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function decodeToRgba(inputPath, width, height, extraVf = '') {
  const vfParts = [];
  if (extraVf) vfParts.push(extraVf);
  vfParts.push(
    `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`,
    'format=rgba'
  );
  return runFfmpeg([
    '-i', inputPath,
    '-vf', vfParts.join(','),
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-frames:v', '1',
    'pipe:1',
  ]);
}

function encodeRgbaToPng(rgbaBuf, width, height, outputPath) {
  mkdirSync(dirname(outputPath), { recursive: true });
  runFfmpeg(
    [
      '-y',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      '-s', `${width}x${height}`,
      '-i', 'pipe:0',
      '-frames:v', '1',
      '-compression_level', '9',
      outputPath,
    ],
    rgbaBuf
  );
}

/**
 * Flood-fill BFS depuis les 4 bords pour retirer uniquement le fond noir extérieur.
 * Adoucit ensuite le contour externe sur 1-2 pixels pour un rendu propre
 * en mode source-over comme en mode additif (lighter).
 */
function floodFillBlackBackground(rgba, width, height, hardThresh = 16, softMax = 56, trimBorderGlow = false) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const maxLum = (idx) => {
    const o = idx * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    return Math.max(r, g, b);
  };

  const tryEnqueue = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = y * width + x;
    if (visited[idx]) return;
    const lum = maxLum(idx);
    if (lum <= hardThresh) {
      visited[idx] = 1;
      isBg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  // Ensemencer les 4 bords
  for (let x = 0; x < width; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  // BFS 4-connexe
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) tryEnqueue(x - 1, y);
    if (x + 1 < width) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y + 1 < height) tryEnqueue(x, y + 1);
  }

  // Propagation douce sur la frange extérieure (halos sombres / anti-aliasing JPEG/PNG)
  const fringe = new Float32Array(total).fill(-1);
  let passes = trimBorderGlow ? 4 : 3;
  let currentBg = isBg;

  for (let p = 0; p < passes; p++) {
    const nextBg = new Uint8Array(currentBg);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (currentBg[idx]) continue;
        const touchesBg =
          (x > 0 && currentBg[idx - 1]) ||
          (x + 1 < width && currentBg[idx + 1]) ||
          (y > 0 && currentBg[idx - width]) ||
          (y + 1 < height && currentBg[idx + width]);
        if (!touchesBg) continue;

        const lum = maxLum(idx);
        const passMax = p === 0 ? softMax : Math.round(softMax * 0.72);
        if (lum <= hardThresh) {
          nextBg[idx] = 1;
          fringe[idx] = 0;
        } else if (lum < passMax) {
          const t = (lum - hardThresh) / (passMax - hardThresh);
          const alpha = Math.max(0, Math.min(1, t * t));
          if (fringe[idx] < 0 || alpha < fringe[idx]) {
            fringe[idx] = alpha;
          }
          if (alpha < 0.08) {
            nextBg[idx] = 1;
          }
        }
      }
    }
    currentBg = nextBg;
  }

  // Appliquer l'alpha et nettoyer le RGB des pixels transparents
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (currentBg[i]) {
      rgba[o] = 0;
      rgba[o + 1] = 0;
      rgba[o + 2] = 0;
      rgba[o + 3] = 0;
    } else if (fringe[i] >= 0) {
      rgba[o + 3] = Math.round(fringe[i] * 255);
      if (rgba[o + 3] === 0) {
        rgba[o] = 0;
        rgba[o + 1] = 0;
        rgba[o + 2] = 0;
      }
    } else {
      rgba[o + 3] = 255;
    }
  }

  return rgba;
}

/**
 * Pour les planètes à halo atmosphérique lumineux sur fond noir pur :
 * - Détourage radial/luminance doux sur l'extérieur pour éliminer tout bord noir net.
 * - Un-premultiply des pixels de halo extérieur (alpha proportionnel à la luminosité),
 *   tout en gardant le corps central 100 % opaque pour préserver les cratères sombres.
 */
function smoothBlackGlowMatte(rgba, width, height, solidThresh = 110, zeroThresh = 6, radialFadeStart = 0.0) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const isExt = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const maxLum = (idx) => {
    const o = idx * 4;
    return Math.max(rgba[o], rgba[o + 1], rgba[o + 2]);
  };

  // BFS sur toute la zone externe dont max(R,G,B) < solidThresh
  const tryEnqueue = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = y * width + x;
    if (visited[idx]) return;
    if (maxLum(idx) < solidThresh) {
      visited[idx] = 1;
      isExt[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) tryEnqueue(x - 1, y);
    if (x + 1 < width) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y + 1 < height) tryEnqueue(x, y + 1);
  }

  // Adoucit la transition entre la zone externe (halo) et l'objet opaque
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxR = Math.min(width, height) / 2;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (!isExt[i]) {
      rgba[o + 3] = 255;
      continue;
    }
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const lum = Math.max(r, g, b);

    if (lum <= zeroThresh) {
      rgba[o] = 0;
      rgba[o + 1] = 0;
      rgba[o + 2] = 0;
      rgba[o + 3] = 0;
      continue;
    }

    let a = (lum - zeroThresh) / Math.max(1, solidThresh - zeroThresh);
    a = Math.max(0, Math.min(1, a));
    // Courbe douce (évite la bande sombre résiduelle)
    const alpha = Math.pow(a, 1.35);

    if (radialFadeStart > 0) {
      const x = i % width;
      const y = (i - x) / width;
      const dist = Math.hypot(x - cx, y - cy) / maxR;
      if (dist > radialFadeStart) {
        const rf = 1 - Math.min(1, (dist - radialFadeStart) / (0.98 - radialFadeStart));
        const finalA = alpha * rf * rf;
        if (finalA < 0.01) {
          rgba[o] = 0;
          rgba[o + 1] = 0;
          rgba[o + 2] = 0;
          rgba[o + 3] = 0;
          continue;
        }
        rgba[o] = Math.min(255, Math.round(r / Math.max(0.22, finalA)));
        rgba[o + 1] = Math.min(255, Math.round(g / Math.max(0.22, finalA)));
        rgba[o + 2] = Math.min(255, Math.round(b / Math.max(0.22, finalA)));
        rgba[o + 3] = Math.round(finalA * 255);
        continue;
      }
    }

    // Un-premultiply modéré pour garder un halo lumineux et naturel sur source-over
    const denom = Math.max(0.22, alpha);
    rgba[o] = Math.min(255, Math.round(r / denom));
    rgba[o + 1] = Math.min(255, Math.round(g / denom));
    rgba[o + 2] = Math.min(255, Math.round(b / denom));
    rgba[o + 3] = Math.round(alpha * 255);
  }

  return rgba;
}

function processCoverOrBackdrop(inputPath, width, height, outputPath, extraVf = '') {
  mkdirSync(dirname(outputPath), { recursive: true });
  const vfParts = [
    `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos`,
    `crop=${width}:${height}`,
  ];
  if (extraVf) vfParts.push(extraVf);
  vfParts.push('format=rgb24');
  runFfmpeg([
    '-y',
    '-i', inputPath,
    '-vf', vfParts.join(','),
    '-frames:v', '1',
    '-compression_level', '9',
    outputPath,
  ]);
}

function parseArgs(argv) {
  const map = {};
  for (let i = 2; i < argv.length; i += 2) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k && k.startsWith('--') && v !== undefined) {
      map[k.slice(2)] = v;
    }
  }
  return map;
}

const args = parseArgs(process.argv);
const outDir = resolve(args.out || 'orbites/assets');

const jobs = [
  {
    name: 'planete_claude.png',
    src: args.planete_claude,
    w: 512,
    h: 512,
    type: 'planet',
    solid: Number(args.planet_solid ?? 95),
    zero: Number(args.planet_zero ?? 8),
    vf: args.planete_claude_vf || '',
  },
  {
    name: 'planete_antigravity.png',
    src: args.planete_antigravity,
    w: 512,
    h: 512,
    type: 'planet',
    solid: Number(args.planet_solid ?? 108),
    zero: Number(args.planet_zero ?? 8),
    vf: args.planete_antigravity_vf || '',
  },
  {
    name: 'sonde.png',
    src: args.sonde,
    w: 256,
    h: 256,
    type: 'sprite',
    hard: Number(args.sonde_hard ?? 18),
    soft: Number(args.sonde_soft ?? 52),
    vf: args.sonde_vf || '',
  },
  {
    name: 'fond.png',
    src: args.fond,
    w: 1920,
    h: 1080,
    type: 'bg',
    vf: args.fond_vf || 'eq=brightness=-0.06:contrast=1.05:saturation=0.92',
  },
  {
    name: 'cover.png',
    src: args.cover,
    w: 1600,
    h: 900,
    type: 'bg',
    vf: args.cover_vf || '',
  },
];

for (const job of jobs) {
  if (!job.src) continue;
  const outPath = resolve(outDir, job.name);
  if (job.type === 'planet') {
    const rgba = decodeToRgba(job.src, job.w, job.h, job.vf);
    smoothBlackGlowMatte(rgba, job.w, job.h, job.solid, job.zero, 0.72);
    encodeRgbaToPng(rgba, job.w, job.h, outPath);
  } else if (job.type === 'sprite') {
    const rgba = decodeToRgba(job.src, job.w, job.h, job.vf);
    floodFillBlackBackground(rgba, job.w, job.h, job.hard, job.soft, true);
    encodeRgbaToPng(rgba, job.w, job.h, outPath);
  } else {
    processCoverOrBackdrop(job.src, job.w, job.h, outPath, job.vf);
  }
  console.log(`OK ${job.name} -> ${outPath} (${job.w}x${job.h})`);
}
