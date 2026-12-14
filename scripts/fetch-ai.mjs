// Descarga (en CI) las IA ligeras y las deja dentro de dist/ai para que viajen EN el APK:
// así la persona no tiene que descargar nada la primera vez. Si algo falla, esa pieza se omite
// y la app vuelve sola a descargarla de internet cuando haga falta.
import { execSync } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync, writeFileSync, copyFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { join } from 'node:path';

const OUT = 'dist/ai';
const LIB_VERSION = '3.5.2';
// Variantes: none = sin IA · light = voz + Qwen 0.5B (≈750 MB) · full = voz + Qwen 1.5B (≈1 GB o más)
const VARIANT = process.env.AI_VARIANT || 'none';
const WHISPER = [
  { repo: 'Xenova/whisper-tiny', onnx: ['encoder_model_quantized.onnx', 'decoder_model_merged_quantized.onnx'] },
  { repo: 'onnx-community/whisper-base_timestamped', onnx: ['encoder_model_quantized.onnx', 'decoder_model_merged_quantized.onnx'] },
];
// Modelos de lenguaje candidatos por variante (el primero que exista y no pase del tamaño máximo)
const MB = 1048576;
// El modelo de lenguaje va como modelo NATIVO (MediaPipe .task), no como wasm: en el navegador no cabía en memoria.
const NATIVE = {
  light: [{ repo: 'litert-community/Qwen2.5-0.5B-Instruct', max: 900 * MB }],
  full: [
    { repo: 'litert-community/Qwen2.5-1.5B-Instruct', max: 1850 * MB },
    { repo: 'litert-community/Qwen2.5-0.5B-Instruct', max: 900 * MB },
  ],
}[VARIANT] || [];
const LLM = [];
const PLAN = VARIANT === 'none' ? [] : [...WHISPER];
console.log('Variante de IA:', VARIANT);

const manifest = { lib: false, models: [], llm: null, llmKey: VARIANT === 'full' ? 'good' : 'light' };
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

async function download(url, dest) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  mkdirSync(join(dest, '..'), { recursive: true });
  await pipeline(Readable.fromWeb(r.body), createWriteStream(dest));
}

// ---- librería (transformers.js + onnxruntime wasm) desde npm
if (VARIANT !== 'none') try {
  const tmp = 'ai-tmp';
  mkdirSync(tmp, { recursive: true });
  execSync(`npm install --prefix ${tmp} @huggingface/transformers@${LIB_VERSION} --no-audit --no-fund --ignore-scripts`, { stdio: 'inherit' });
  const dist = join(tmp, 'node_modules/@huggingface/transformers/dist');
  mkdirSync(join(OUT, 'lib'), { recursive: true });
  copyFileSync(join(dist, 'transformers.min.js'), join(OUT, 'lib/transformers.min.js'));
  let n = 0;
  for (const f of readdirSync(dist)) {
    if (/^ort-wasm.*\.(wasm|mjs)$/.test(f)) { copyFileSync(join(dist, f), join(OUT, 'lib', f)); n++; }
  }
  // algunos empaquetados dejan el runtime en onnxruntime-web
  const ort = join(tmp, 'node_modules/onnxruntime-web/dist');
  if (existsSync(ort)) for (const f of readdirSync(ort)) if (/^ort-wasm.*\.(wasm|mjs)$/.test(f) && !existsSync(join(OUT, 'lib', f))) { copyFileSync(join(ort, f), join(OUT, 'lib', f)); n++; }
  console.log(`lib: transformers.min.js + ${n} archivos ort-wasm`);
  manifest.lib = n > 0;
  rmSync(tmp, { recursive: true, force: true });
} catch (e) {
  console.log('lib omitida:', e.message);
  rmSync(join(OUT, 'lib'), { recursive: true, force: true });
}

// ---- modelos desde Hugging Face
async function fetchModel(m, maxFile) {
  const dir = join(OUT, 'models', m.repo);
  try {
    const r = await fetch(`https://huggingface.co/api/models/${m.repo}/tree/main?recursive=1`);
    if (!r.ok) throw new Error(`lista HTTP ${r.status}`);
    const files = (await r.json()).filter((f) => f.type === 'file');
    const want = files.filter((f) => {
      if (f.path.startsWith('onnx/')) return m.onnx.includes(f.path.slice(5));
      if (f.path.includes('/')) return false;
      return /\.(json|txt)$/.test(f.path) && f.size < 25 * 1024 * 1024;
    });
    for (const o of m.onnx) if (!want.some((f) => f.path === `onnx/${o}`)) throw new Error(`falta onnx/${o}; hay: ${files.filter((f) => f.path.startsWith('onnx/')).map((f) => `${f.path.slice(5)} ${mb(f.size)}`).join(', ')}`);
    for (const f of want) if (f.size > maxFile) throw new Error(`${f.path} pesa ${mb(f.size)} (máximo ${mb(maxFile)})`);
    for (const f of want) {
      await download(`https://huggingface.co/${m.repo}/resolve/main/${f.path}`, join(dir, f.path));
      console.log(`  ${m.repo}/${f.path} ${mb(statSync(join(dir, f.path)).size)}`);
    }
    manifest.models.push(m.repo);
    return true;
  } catch (e) {
    console.log(`modelo omitido ${m.repo}: ${e.message}`);
    rmSync(dir, { recursive: true, force: true });
    return false;
  }
}

if (manifest.lib) {
  for (const m of PLAN) await fetchModel(m, 300 * MB);
  for (const c of LLM) {
    if (await fetchModel({ repo: c.repo, onnx: ['model_q4.onnx'] }, c.max)) { manifest.llm = c.repo; break; }
  }
}

// ---- modelo nativo (.task) para el plugin de Android
rmSync('native-llm', { recursive: true, force: true });
for (const c of NATIVE) {
  try {
    const r = await fetch(`https://huggingface.co/api/models/${c.repo}/tree/main?recursive=1`);
    if (!r.ok) throw new Error(`lista HTTP ${r.status}`);
    const files = (await r.json()).filter((f) => f.type === 'file' && f.path.endsWith('.task'));
    console.log(`  ${c.repo}: ${files.map((f) => `${f.path} ${mb(f.size)}`).join(' | ') || 'sin .task'}`);
    // preferir cuantizado 8 bits con contexto 1280 (el que usa el plugin); si no, el más pequeño que quepa
    const ok = files.filter((f) => f.size <= c.max);
    const pick = ok.find((f) => /q8/i.test(f.path) && /ekv1280/i.test(f.path)) || ok.sort((a, b) => a.size - b.size)[0];
    if (!pick) throw new Error('ningún .task cabe');
    await download(`https://huggingface.co/${c.repo}/resolve/main/${pick.path}`, join('native-llm', 'model.task'));
    console.log(`  nativo: ${c.repo}/${pick.path} ${mb(statSync(join('native-llm', 'model.task')).size)}`);
    manifest.native = { repo: c.repo, file: pick.path };
    break;
  } catch (e) {
    console.log(`modelo nativo omitido ${c.repo}: ${e.message}`);
    rmSync('native-llm', { recursive: true, force: true });
  }
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest));
console.log('IA incluida:', JSON.stringify(manifest));
