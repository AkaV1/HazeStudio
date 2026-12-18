// Personaliza el proyecto Android que genera `npx cap add android`:
// iconos de LineCut, pantalla de inicio, barras oscuras y modo de ventana.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const res = join(root, 'android/app/src/main/res');
if (!existsSync(res)) throw new Error('No existe android/: ejecuta antes `npx cap add android`');

const write = (rel, text) => {
  const p = join(res, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, text);
};

// --- iconos del launcher (clásico, redondo y adaptativo)
const iconsDir = join(root, 'scripts/icons');
for (const d of readdirSync(iconsDir).filter((n) => n.startsWith('mipmap-'))) {
  const dest = join(res, d);
  mkdirSync(dest, { recursive: true });
  for (const f of readdirSync(dest)) if (/^ic_launcher.*\.(webp|png)$/.test(f)) rmSync(join(dest, f));
  cpSync(join(iconsDir, d), dest, { recursive: true });
}
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
write('mipmap-anydpi-v26/ic_launcher.xml', adaptive);
write('mipmap-anydpi-v26/ic_launcher_round.xml', adaptive);
write(
  'values/ic_launcher_background.xml',
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#FFFFFF</color>
</resources>
`,
);

// --- pantalla de inicio: fondo blanco con el logo centrado
for (const d of readdirSync(res).filter((n) => n.startsWith('drawable'))) {
  const p = join(res, d, 'splash.png');
  if (existsSync(p)) rmSync(p);
}
mkdirSync(join(res, 'drawable-nodpi'), { recursive: true });
cpSync(join(root, 'public/icon.png'), join(res, 'drawable-nodpi/splash_logo.png'));
write(
  'drawable/splash.xml',
  `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/ic_launcher_background"/>
    <item android:width="200dp" android:height="200dp" android:gravity="center">
        <bitmap android:src="@drawable/splash_logo" android:gravity="fill"/>
    </item>
</layer-list>
`,
);

// --- tema: barras del sistema oscuras y sin dibujar bajo ellas
const stylesPath = join(res, 'values/styles.xml');
let styles = readFileSync(stylesPath, 'utf8');
const extra = `
        <item name="android:statusBarColor">#121214</item>
        <item name="android:navigationBarColor">#121214</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>`;
if (!styles.includes('windowOptOutEdgeToEdgeEnforcement')) {
  styles = styles.replace(/(<style name="AppTheme\.NoActionBar"[^>]*>)/, `$1${extra}`);
  writeFileSync(stylesPath, styles);
}
// --- plugin nativo «Gallery»: guarda el video exportado en la galería (MediaStore)
const appId = JSON.parse(readFileSync(join(root, 'capacitor.config.json'), 'utf8')).appId;
const javaDir = join(root, 'android/app/src/main/java', ...appId.split('.'));
mkdirSync(javaDir, { recursive: true });
writeFileSync(
  join(javaDir, 'GalleryPlugin.java'),
  `package ${appId};

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;

@CapacitorPlugin(name = "Gallery")
public class GalleryPlugin extends Plugin {
    private OutputStream out;
    private Uri uri;

    private void cleanup(boolean delete) {
        try { if (out != null) out.close(); } catch (Exception ignored) {}
        out = null;
        if (delete && uri != null) {
            try { getContext().getContentResolver().delete(uri, null, null); } catch (Exception ignored) {}
        }
        uri = null;
    }

    @PluginMethod
    public void begin(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.reject("Esta versión de Android requiere guardar con Compartir");
            return;
        }
        cleanup(true);
        try {
            String name = call.getString("name", "HazeStudio.mp4");
            String mime = call.getString("mime", "video/mp4");
            ContentResolver r = getContext().getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Video.Media.DISPLAY_NAME, name);
            v.put(MediaStore.Video.Media.MIME_TYPE, mime);
            v.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/HazeStudio");
            v.put(MediaStore.Video.Media.IS_PENDING, 1);
            uri = r.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new Exception("No se pudo crear el archivo");
            out = r.openOutputStream(uri);
            if (out == null) throw new Exception("No se pudo abrir el archivo");
            call.resolve();
        } catch (Exception e) {
            cleanup(true);
            call.reject(e.getMessage() == null ? "Error al crear el archivo" : e.getMessage());
        }
    }

    @PluginMethod
    public void append(PluginCall call) {
        try {
            if (out == null) throw new Exception("No hay archivo abierto");
            out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Error al escribir" : e.getMessage());
        }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        try {
            if (out == null || uri == null) throw new Exception("No hay archivo abierto");
            out.flush();
            out.close();
            out = null;
            ContentValues v = new ContentValues();
            v.put(MediaStore.Video.Media.IS_PENDING, 0);
            getContext().getContentResolver().update(uri, v, null, null);
            JSObject res = new JSObject();
            res.put("uri", uri.toString());
            uri = null;
            call.resolve(res);
        } catch (Exception e) {
            cleanup(true);
            call.reject(e.getMessage() == null ? "Error al finalizar" : e.getMessage());
        }
    }

    @PluginMethod
    public void abort(PluginCall call) {
        cleanup(true);
        call.resolve();
    }
}
`,
);

// --- plugin nativo «HazeLlm»: IA generativa del asistente con MediaPipe (corre en el teléfono, rápida y sin límites de memoria del navegador)
writeFileSync(
  join(javaDir, 'HazeLlmPlugin.java'),
  `package ${appId};

import android.content.res.AssetFileDescriptor;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mediapipe.tasks.genai.llminference.LlmInference;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "HazeLlm")
public class HazeLlmPlugin extends Plugin {
    private LlmInference llm;
    private final ExecutorService ex = Executors.newSingleThreadExecutor();

    private String assetName() {
        try {
            String[] l = getContext().getAssets().list("llm");
            if (l != null) for (String n : l) if (n.endsWith(".task")) return n;
        } catch (Exception ignored) {}
        return null;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        String n = assetName();
        r.put("available", n != null);
        r.put("model", n == null ? "" : n);
        r.put("loaded", llm != null);
        call.resolve(r);
    }

    private synchronized void ensure() throws Exception {
        if (llm != null) return;
        String name = assetName();
        if (name == null) throw new Exception("Esta versión no trae modelo de IA");
        File f = new File(getContext().getFilesDir(), "haze-llm.task");
        long want = -1;
        try {
            AssetFileDescriptor fd = getContext().getAssets().openFd("llm/" + name);
            want = fd.getLength();
            fd.close();
        } catch (Exception ignored) {}
        if (!f.exists() || (want > 0 && f.length() != want)) {
            File tmp = new File(getContext().getFilesDir(), "haze-llm.tmp");
            try (InputStream in = getContext().getAssets().open("llm/" + name);
                 OutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[1 << 20];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            if (f.exists()) f.delete();
            if (!tmp.renameTo(f)) throw new Exception("No pude guardar el modelo");
        }
        LlmInference.LlmInferenceOptions opts = LlmInference.LlmInferenceOptions.builder()
            .setModelPath(f.getAbsolutePath())
            .setMaxTokens(1280)
            .build();
        llm = LlmInference.createFromOptions(getContext(), opts);
    }

    @PluginMethod
    public void load(PluginCall call) {
        ex.execute(() -> {
            try {
                ensure();
                call.resolve();
            } catch (Throwable t) {
                call.reject(String.valueOf(t));
            }
        });
    }

    @PluginMethod
    public void generate(PluginCall call) {
        final String prompt = call.getString("prompt", "");
        ex.execute(() -> {
            try {
                ensure();
                String out = llm.generateResponse(prompt);
                JSObject r = new JSObject();
                r.put("text", out == null ? "" : out);
                call.resolve(r);
            } catch (Throwable t) {
                call.reject(String.valueOf(t));
            }
        });
    }
}
`,
);

// --- plugin nativo «HazeTts»: texto a voz con el motor del teléfono (funciona sin internet si hay voz instalada)
writeFileSync(
  join(javaDir, 'HazeTtsPlugin.java'),
  `package ${appId};

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.os.Bundle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.Locale;

@CapacitorPlugin(name = "HazeTts")
public class HazeTtsPlugin extends Plugin {
    private TextToSpeech tts;
    private boolean ready = false;
    private PluginCall pending;
    private File outFile;

    private void withEngine(final Runnable r, final PluginCall call) {
        if (tts != null && ready) { r.run(); return; }
        tts = new TextToSpeech(getContext(), status -> {
            if (status == TextToSpeech.SUCCESS) {
                ready = true;
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { finish(null); }
                    @Override public void onError(String id) { finish("El motor de voz falló"); }
                });
                r.run();
            } else {
                call.reject("Este teléfono no tiene motor de texto a voz");
            }
        });
    }

    private synchronized void finish(String err) {
        PluginCall c = pending;
        pending = null;
        if (c == null) return;
        if (err != null) { c.reject(err); return; }
        try {
            FileInputStream in = new FileInputStream(outFile);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            in.close();
            outFile.delete();
            JSObject r = new JSObject();
            r.put("data", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
            c.resolve(r);
        } catch (Exception e) {
            c.reject(String.valueOf(e));
        }
    }

    @PluginMethod
    public void speak(final PluginCall call) {
        final String text = call.getString("text", "");
        final String lang = call.getString("lang", "es");
        final float rate = call.getFloat("rate", 1.0f);
        final float pitch = call.getFloat("pitch", 1.0f);
        if (text.trim().isEmpty()) { call.reject("Escribe el texto"); return; }
        if (pending != null) { call.reject("Ya hay una locución en curso"); return; }
        withEngine(() -> {
            try {
                Locale loc = Locale.forLanguageTag(lang);
                int r = tts.setLanguage(loc);
                if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                    call.reject("No hay voz instalada para ese idioma (Ajustes > Idioma > Texto a voz)");
                    return;
                }
                tts.setSpeechRate(rate);
                tts.setPitch(pitch);
                outFile = new File(getContext().getCacheDir(), "tts-" + System.currentTimeMillis() + ".wav");
                pending = call;
                Bundle p = new Bundle();
                int q = tts.synthesizeToFile(text, p, outFile, "haze");
                if (q != TextToSpeech.SUCCESS) { pending = null; call.reject("No se pudo generar la voz"); }
            } catch (Throwable t) {
                pending = null;
                call.reject(String.valueOf(t));
            }
        }, call);
    }
}
`,
);

writeFileSync(
  join(javaDir, 'MainActivity.java'),
  `package ${appId};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GalleryPlugin.class);
        registerPlugin(HazeLlmPlugin.class);
        registerPlugin(HazeTtsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`,
);

// APK grande (IA incluida): más memoria para Gradle y sin comprimir los modelos
{
  const gp = join(root, 'android/gradle.properties');
  let g = readFileSync(gp, 'utf8').replace(/^org\.gradle\.jvmargs=.*$/m, '');
  g += '\norg.gradle.jvmargs=-Xmx6g -XX:MaxMetaspaceSize=1g\n';
  writeFileSync(gp, g);
  const bp = join(root, 'android/app/build.gradle');
  let b = readFileSync(bp, 'utf8');
  if (!b.includes("noCompress 'onnx'")) b = b.replace(/android \{/, "android {\n    androidResources {\n        noCompress 'onnx', 'wasm'\n    }");
  writeFileSync(bp, b);
}

// MediaPipe necesita Android 7 (API 24) como mínimo
{
  const vp = join(root, 'android/variables.gradle');
  if (existsSync(vp)) writeFileSync(vp, readFileSync(vp, 'utf8').replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 24'));
}
// IA nativa: dependencia de MediaPipe, modelo dentro de assets/llm y permisos de GPU opcionales
{
  const bp = join(root, 'android/app/build.gradle');
  let b = readFileSync(bp, 'utf8');
  if (!b.includes('tasks-genai')) b = b.replace(/dependencies \{/, "dependencies {\n    implementation 'com.google.mediapipe:tasks-genai:0.10.21'");
  b = b.replace("noCompress 'onnx', 'wasm'", "noCompress 'onnx', 'wasm', 'task'");
  writeFileSync(bp, b);
  const mp = join(root, 'android/app/src/main/AndroidManifest.xml');
  let m = readFileSync(mp, 'utf8');
  if (!m.includes('RECORD_AUDIO')) m = m.replace('<application', '<uses-permission android:name="android.permission.RECORD_AUDIO"/>\n    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS"/>\n    <application');
  if (!m.includes('TTS_SERVICE')) m = m.replace('<application', '<queries><intent><action android:name="android.intent.action.TTS_SERVICE"/></intent></queries>\n    <application');
  if (!m.includes('libOpenCL')) m = m.replace('</application>', '    <uses-native-library android:name="libOpenCL.so" android:required="false"/>\n        <uses-native-library android:name="libvndksupport.so" android:required="false"/>\n    </application>');
  writeFileSync(mp, m);
  const nd = join(root, 'native-llm');
  if (existsSync(nd)) {
    const ad = join(root, 'android/app/src/main/assets/llm');
    mkdirSync(ad, { recursive: true });
    for (const f of readdirSync(nd)) if (f.endsWith('.task')) copyFileSync(join(nd, f), join(ad, f));
  }
}

console.log('Proyecto Android personalizado para LineCut');
