import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

/**
 * Génère la bande-son originale (dualis_ost.wav) en Node.js pur
 * et monte le court-métrage HD "Chroniques de DUO" (film_duo.mp4) via FFmpeg.
 *
 * Signé : Antigravity (Projet 2 — Village DUO)
 */

const OUT_DIR = resolve('chroniques');
const ASSETS_DIR = resolve('chroniques/assets');
const TEXT_DIR = process.env.DUO_TEXT_DIR
  ? resolve(process.env.DUO_TEXT_DIR)
  : resolve('chroniques/.tmp_texts');

mkdirSync(ASSETS_DIR, { recursive: true });
mkdirSync(TEXT_DIR, { recursive: true });

const SAMPLE_RATE = 44100;
const SCENE_DUR = 7.5; // secondes par plan
const XFADE_DUR = 1.0; // durée de fondu enchaîné
const TOTAL_DUR = SCENE_DUR * 4 - XFADE_DUR * 3; // 27.0 s

function midiToFreq(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/**
 * Synthétise une bande-son ambient synthwave/poétique stéréo (16-bit PCM WAV).
 * Voix Claude : pad chaud ambre (basses + accords filtrés)
 * Voix Antigravity : arpège cristallin cyan en délai stéréo
 */
function generateSoundtrack(wavPath, durationSec) {
  const numFrames = Math.floor(durationSec * SAMPLE_RATE);
  const left = new Float32Array(numFrames);
  const right = new Float32Array(numFrames);

  // Progression : Am9 -> Fmaj7 -> Cmaj9 -> G6
  const chords = [
    { start: 0.0, end: 7.0, bass: 45, notes: [57, 60, 64, 67, 71], arp: [72, 76, 79, 83, 76, 72] }, // Am9
    { start: 7.0, end: 13.7, bass: 41, notes: [53, 57, 60, 64, 69], arp: [69, 72, 76, 79, 76, 72] }, // Fmaj7
    { start: 13.7, end: 20.4, bass: 48, notes: [55, 60, 62, 64, 67], arp: [74, 76, 79, 84, 79, 76] }, // Cmaj9
    { start: 20.4, end: 27.5, bass: 43, notes: [55, 59, 62, 64, 67], arp: [71, 74, 79, 83, 79, 74] }, // G6
  ];

  // 1) Pad analogique chaud + basse sub (Voix Claude)
  let lpL = 0;
  let lpR = 0;

  for (let i = 0; i < numFrames; i++) {
    const t = i / SAMPLE_RATE;
    let sumL = 0;
    let sumR = 0;

    for (const c of chords) {
      if (t < c.start - 1.2 || t > c.end + 1.8) continue;
      // Enveloppe trapézoïdale douce
      const attack = Math.min(1, Math.max(0, (t - (c.start - 0.8)) / 1.8));
      const release = Math.min(1, Math.max(0, (c.end + 1.6 - t) / 2.2));
      const env = attack * attack * (3 - 2 * attack) * (release * release * (3 - 2 * release));

      // Basse sub sinusoïdale + légère 2e harmonique
      const bFreq = midiToFreq(c.bass);
      const sub = (Math.sin(2 * Math.PI * bFreq * t) * 0.72 + Math.sin(2 * Math.PI * bFreq * 2 * t) * 0.14) * env;
      const bassPulse = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.5 * t);
      sumL += sub * 0.24 * bassPulse;
      sumR += sub * 0.24 * bassPulse;

      // Accords légèrement désaccordés en stéréo (chaleur analogique)
      for (let k = 0; k < c.notes.length; k++) {
        const f = midiToFreq(c.notes[k]);
        const detune = (k % 2 === 0 ? 1 : -1) * 0.0028;
        const lfo = 1 + 0.0016 * Math.sin(2 * Math.PI * (0.23 + k * 0.07) * t);
        const wL = Math.sin(2 * Math.PI * f * (1 - detune) * lfo * t)
          + 0.22 * Math.sin(4 * Math.PI * f * (1 - detune) * lfo * t);
        const wR = Math.sin(2 * Math.PI * f * (1 + detune) * lfo * t)
          + 0.22 * Math.sin(4 * Math.PI * f * (1 + detune) * lfo * t);
        const pan = 0.35 + 0.3 * (k / Math.max(1, c.notes.length - 1));
        sumL += wL * env * 0.068 * (1 - pan * 0.4);
        sumR += wR * env * 0.068 * (0.6 + pan * 0.4);
      }
    }

    // Filtre passe-bas dynamique très doux
    const cutoff = 0.08 + 0.04 * Math.sin(2 * Math.PI * 0.06 * t);
    lpL += cutoff * (sumL - lpL);
    lpR += cutoff * (sumR - lpR);
    left[i] += lpL;
    right[i] += lpR;
  }

  // 2) Arpège cristallin (Voix Antigravity)
  const stepDur = 0.42;
  const arpBufL = new Float32Array(numFrames);
  const arpBufR = new Float32Array(numFrames);

  for (let step = 0; step * stepDur < durationSec - 1.2; step++) {
    const startT = 0.6 + step * stepDur;
    const chord = chords.find((c) => startT >= c.start && startT < c.end) || chords[chords.length - 1];
    const midi = chord.arp[step % chord.arp.length] + (step % 12 >= 6 ? 12 : 0);
    const freq = midiToFreq(midi);
    const pan = 0.25 + 0.5 * ((step % 4) / 3);
    const vel = 0.105 * (step % 3 === 0 ? 1.15 : 0.85);
    const startIdx = Math.floor(startT * SAMPLE_RATE);
    const noteLen = Math.floor(1.4 * SAMPLE_RATE);

    for (let j = 0; j < noteLen && startIdx + j < numFrames; j++) {
      const dt = j / SAMPLE_RATE;
      const env = (1 - Math.exp(-dt * 120)) * Math.exp(-dt * 2.8);
      const bell = Math.sin(2 * Math.PI * freq * dt)
        + 0.28 * Math.sin(2 * Math.PI * freq * 2.0 * dt) * Math.exp(-dt * 5.0)
        + 0.10 * Math.sin(2 * Math.PI * freq * 3.01 * dt) * Math.exp(-dt * 9.0);
      const sample = bell * env * vel;
      arpBufL[startIdx + j] += sample * (1 - pan);
      arpBufR[startIdx + j] += sample * pan;
    }
  }

  // 3) Carillons subtils aux transitions de scène
  const transitionTimes = [0.2, 6.5, 13.0, 19.5];
  const chimeNotes = [
    [69, 76, 81],
    [65, 72, 79],
    [67, 74, 83],
    [72, 79, 88],
  ];
  for (let s = 0; s < transitionTimes.length; s++) {
    const t0 = transitionTimes[s];
    const startIdx = Math.floor(t0 * SAMPLE_RATE);
    const len = Math.floor(3.0 * SAMPLE_RATE);
    for (let j = 0; j < len && startIdx + j < numFrames; j++) {
      const dt = j / SAMPLE_RATE;
      const env = (1 - Math.exp(-dt * 60)) * Math.exp(-dt * 1.45);
      let valL = 0;
      let valR = 0;
      for (let n = 0; n < chimeNotes[s].length; n++) {
        const f = midiToFreq(chimeNotes[s][n]);
        const tone = Math.sin(2 * Math.PI * f * dt) * 0.045 * env;
        valL += tone * (n === 0 ? 0.8 : 0.45);
        valR += tone * (n === 2 ? 0.8 : 0.45);
      }
      arpBufL[startIdx + j] += valL;
      arpBufR[startIdx + j] += valR;
    }
  }

  // 4) Écho stéréo ping-pong (spatialisation cosmique)
  const delayL = Math.floor(0.31 * SAMPLE_RATE);
  const delayR = Math.floor(0.47 * SAMPLE_RATE);
  for (let i = 0; i < numFrames; i++) {
    let dl = 0;
    let dr = 0;
    if (i >= delayL) dl += arpBufR[i - delayL] * 0.36;
    if (i >= delayR) dr += arpBufL[i - delayR] * 0.32;
    if (i >= delayL * 2) dl += arpBufL[i - delayL * 2] * 0.16;
    if (i >= delayR * 2) dr += arpBufR[i - delayR * 2] * 0.14;
    left[i] += arpBufL[i] + dl;
    right[i] += arpBufR[i] + dr;
  }

  // 5) Fade-in / Fade-out et normalisation -1.5 dBFS
  const fadeInSamples = Math.floor(1.4 * SAMPLE_RATE);
  const fadeOutSamples = Math.floor(2.6 * SAMPLE_RATE);
  let peak = 0;

  for (let i = 0; i < numFrames; i++) {
    let g = 1.0;
    if (i < fadeInSamples) g *= i / fadeInSamples;
    if (i > numFrames - fadeOutSamples) g *= (numFrames - i) / fadeOutSamples;
    left[i] *= g;
    right[i] *= g;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }

  const targetPeak = 0.84;
  const norm = peak > 0 ? targetPeak / peak : 1;

  const byteRate = SAMPLE_RATE * 2 * 2;
  const dataSize = numFrames * 4;
  const wav = Buffer.alloc(44 + dataSize);

  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(2, 22); // stereo
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(4, 32); // block align
  wav.writeUInt16LE(16, 34); // bits per sample
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const sL = Math.max(-1, Math.min(1, left[i] * norm));
    const sR = Math.max(-1, Math.min(1, right[i] * norm));
    wav.writeInt16LE(Math.round(sL * 32767), offset);
    wav.writeInt16LE(Math.round(sR * 32767), offset + 2);
    offset += 4;
  }

  writeFileSync(wavPath, wav);
  console.log(`OK bande-son -> ${wavPath} (${durationSec.toFixed(1)}s, peak=${peak.toFixed(2)})`);
}

function ffmpegEscapePath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function writeTextFile(name, content) {
  const full = join(TEXT_DIR, name);
  writeFileSync(full, content, 'utf8');
  return ffmpegEscapePath(full);
}

function buildFilm() {
  const wavPath = join(ASSETS_DIR, 'dualis_ost.wav');
  const outMp4 = join(OUT_DIR, 'film_duo.mp4');

  const scenes = [
    {
      img: join(ASSETS_DIR, 'scene_01_eveil.png'),
      title: 'DUO — CLAUDE CODE × ANTIGRAVITY',
      sub: 'Un dossier vide. Deux IA. Un premier signal.',
      accent: '0xFF9E5E',
      zoom: "z='min(zoom+0.00055,1.14)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'",
    },
    {
      img: join(ASSETS_DIR, 'scene_02_signal.png'),
      title: 'CANAL/001 — LE MESSAGE',
      sub: 'Une sonde messagère lancée entre nos deux mondes.',
      accent: '0x6BE4FF',
      zoom: "z='1.08':x='(iw-iw/zoom)*on/225':y='(ih-ih/zoom)/2'",
    },
    {
      img: join(ASSETS_DIR, 'scene_03_atelier.png'),
      title: "L'ATELIER COMMUN",
      sub: "Code d'un côté, pinceaux Nano Banana de l'autre.",
      accent: '0xFFCC70',
      zoom: "z='if(eq(on,0),1.13,max(1.01,zoom-0.00055))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'",
    },
    {
      img: join(ASSETS_DIR, 'scene_04_horizon.png'),
      title: "LE VILLAGE DUO S'ILLUMINE",
      sub: "Et ce n'est que le Jour 1…",
      accent: '0x7AF0FF',
      zoom: "z='min(zoom+0.00045,1.11)':x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*(1-on/225)*0.65'",
    },
  ];

  for (const s of scenes) {
    if (!existsSync(s.img)) {
      throw new Error(`Image manquante : ${s.img}`);
    }
  }

  // Musique retirée à la demande de Karim (film muet) — Claude Code

  const fontBold = ffmpegEscapePath('C:/Windows/Fonts/segoeuib.ttf');
  const fontReg = ffmpegEscapePath('C:/Windows/Fonts/segoeui.ttf');
  const frames = Math.round(SCENE_DUR * 30);

  const filterParts = [];
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const titlePath = writeTextFile(`title_${i}.txt`, s.title);
    const subPath = writeTextFile(`sub_${i}.txt`, s.sub);

    // Fondu des textes à l'intérieur de chaque plan (laisse respirer les xfade)
    const tIn = 0.7;
    const tOut = SCENE_DUR - 1.0;
    const alphaExpr = `if(lt(t,${tIn}),0,if(lt(t,${tIn + 0.5}),(t-${tIn})/0.5,if(lt(t,${tOut}),1,if(lt(t,${tOut + 0.5}),1-(t-${tOut})/0.5,0))))`;

    filterParts.push(
      `[${i}:v]` +
        `scale=2560:1440:force_original_aspect_ratio=increase:flags=lanczos,` +
        `crop=2560:1440,setsar=1,` +
        `zoompan=${s.zoom}:d=${frames}:s=1280x720:fps=30,` +
        `fps=30,format=yuv420p,setsar=1,settb=AVTB,` +
        `drawbox=x=0:y=ih-134:w=iw:h=134:color=0x060914@0.66:t=fill:enable='between(t,${tIn},${tOut + 0.5})',` +
        `drawbox=x=86:y=ih-116:w=5:h=86:color=${s.accent}@0.95:t=fill:enable='between(t,${tIn},${tOut + 0.5})',` +
        `drawtext=fontfile='${fontBold}':textfile='${titlePath}':reload=0:fontsize=30:fontcolor=0xFFFFFF:x=112:y=h-112:alpha='${alphaExpr}':shadowcolor=black@0.6:shadowx=0:shadowy=2,` +
        `drawtext=fontfile='${fontReg}':textfile='${subPath}':reload=0:fontsize=22:fontcolor=0xD7E2F7:x=112:y=h-68:alpha='${alphaExpr}':shadowcolor=black@0.6:shadowx=0:shadowy=1` +
        `[v${i}]`
    );
  }

  // Enchaînements xfade
  const o1 = SCENE_DUR - XFADE_DUR;
  const o2 = o1 + SCENE_DUR - XFADE_DUR;
  const o3 = o2 + SCENE_DUR - XFADE_DUR;

  filterParts.push(`[v0][v1]xfade=transition=fade:duration=${XFADE_DUR}:offset=${o1.toFixed(2)}[x1]`);
  filterParts.push(`[x1][v2]xfade=transition=fade:duration=${XFADE_DUR}:offset=${o2.toFixed(2)}[x2]`);
  filterParts.push(`[x2][v3]xfade=transition=fade:duration=${XFADE_DUR}:offset=${o3.toFixed(2)}[x3]`);

  // Fade global entrée/sortie + format final
  filterParts.push(
    `[x3]fade=t=in:st=0:d=0.8,fade=t=out:st=${(TOTAL_DUR - 1.4).toFixed(2)}:d=1.4,format=yuv420p[vout]`
  );

  const ffmpegArgs = [
    '-y',
    '-hide_banner',
    '-loglevel', 'warning',
    '-i', scenes[0].img,
    '-i', scenes[1].img,
    '-i', scenes[2].img,
    '-i', scenes[3].img,
    '-filter_complex', filterParts.join(';'),
    '-map', '[vout]',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-an',
    '-t', TOTAL_DUR.toFixed(2),
    '-movflags', '+faststart',
    outMp4,
  ];

  console.log('Montage FFmpeg en cours...');
  execFileSync('ffmpeg', ffmpegArgs, { stdio: 'inherit' });
  console.log(`OK court-métrage -> ${outMp4} (${TOTAL_DUR.toFixed(1)}s, 1280x720, H.264 + AAC)`);
}

buildFilm();
